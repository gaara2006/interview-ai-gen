const express = require("express");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const Interview = require("../models/Interview");
const User = require("../models/User");
const evaluateInterview = require("../services/evaluateInterview");

const router = express.Router();
const ai = require("../services/ai/aiProvider");
const {normalizeConfig} = require("../services/interviewConfig");
const ResumeReview = require("../models/ResumeReview");

async function authenticateToken(req, res, next) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ message: "Authentication required. Please log in." });
  }

  if (!process.env.JWT_SECRET) {
    return res.status(500).json({ message: "Server authentication is not configured." });
  }

  try {
    const token = authHeader.slice("Bearer ".length);
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    if (!decoded.userId || !mongoose.isValidObjectId(decoded.userId)) {
      return res.status(401).json({ message: "Invalid login session. Please log in again." });
    }

    const userExists = await User.exists({ _id: decoded.userId });
    if (!userExists) {
      return res.status(401).json({ message: "Account not found. Please log in again." });
    }

    req.userId = decoded.userId;
    return next();
  } catch (error) {
    return res.status(401).json({ message: "Session expired or invalid. Please log in again." });
  }
}

router.use(authenticateToken);
router.use(require("../services/aiRateLimit"));

// Re-evaluate a user's retry for one answer. This powers the Answer Improvement Coach.
router.post("/coach-answer", async (req, res) => {
  try {
    const { type, question, originalAnswer, retryAnswer } = req.body || {};
    const allowedTypes = ["HR", "Technical", "Communication"];

    if (!allowedTypes.includes(type)) {
      return res.status(400).json({ message: "Choose a valid interview type." });
    }
    const fields = [question, originalAnswer, retryAnswer];
    if (fields.some((value) => typeof value !== "string" || !value.trim())) {
      return res.status(400).json({ message: "Question, first answer, and retry answer are required." });
    }
    if (question.length > 1000 || originalAnswer.length > 10000 || retryAnswer.length > 10000) {
      return res.status(400).json({ message: "The question or answer is too long." });
    }
    if (!ai.configured()) {
      return res.status(503).json({ message: "Answer coaching is not configured on the server yet." });
    }

    const result = await require("../services/coachRetryAnswer")({
      type,
      question: question.trim(),
      originalAnswer: originalAnswer.trim(),
      retryAnswer: retryAnswer.trim(),
    });
    return res.json({ result });
  } catch (error) {
    console.error("Answer coach failed:", error.name || "Error", error.message);
    return res.status(502).json({ message: "The AI coach could not review this retry right now. Please try again." });
  }
});

// Dashboard metrics and recent interview practice for the authenticated user.
router.get("/dashboard", async (req, res) => {
  try {
    const userObjectId = new mongoose.Types.ObjectId(req.userId);

    const [aggregateResult, recent] = await Promise.all([
      Interview.aggregate([
        { $match: { userId: userObjectId } },
        {
          $group: {
            _id: null,
            totalSessions: { $sum: 1 },
            questionsPracticed: { $sum: { $size: "$questions" } },
            practiceSeconds: { $sum: "$durationSeconds" },
          },
        },
      ]),
      Interview.find({ userId: userObjectId })
        .sort({ completedAt: -1 })
        .limit(5)
        .select("type questions durationSeconds completedAt")
        .lean(),
    ]);

    const stats = aggregateResult[0] || {
      totalSessions: 0,
      questionsPracticed: 0,
      practiceSeconds: 0,
    };

    return res.json({
      stats: {
        totalSessions: stats.totalSessions,
        questionsPracticed: stats.questionsPracticed,
        practiceMinutes: Math.round(stats.practiceSeconds / 60),
      },
      recent: recent.map((session) => ({
        id: session._id,
        type: session.type,
        questionCount: session.questions.length,
        durationSeconds: session.durationSeconds,
        completedAt: session.completedAt,
      })),
    });
  } catch (error) {
    console.error("Dashboard stats error:", error.message);
    return res.status(500).json({ message: "Unable to load dashboard data." });
  }
});

/* GET /api/interviews/progress */
router.get("/progress", async (req, res) => {
  try {
    const userObjectId = new mongoose.Types.ObjectId(req.userId);

    const [overall, byType] = await Promise.all([
      Interview.aggregate([
        { $match: { userId: userObjectId } },
        {
          $group: {
            _id: null,
            totalSessions: { $sum: 1 },
            totalQuestions: { $sum: { $size: "$questions" } },
            totalSeconds: { $sum: "$durationSeconds" },
          },
        },
      ]),
      Interview.aggregate([
        { $match: { userId: userObjectId } },
        {
          $group: {
            _id: "$type",
            sessions: { $sum: 1 },
            questions: { $sum: { $size: "$questions" } },
            seconds: { $sum: "$durationSeconds" },
          },
        },
        { $sort: { _id: 1 } },
      ]),
    ]);

    const totals = overall[0] || {
      totalSessions: 0,
      totalQuestions: 0,
      totalSeconds: 0,
    };

    return res.json({
      totalSessions: totals.totalSessions,
      totalQuestions: totals.totalQuestions,
      totalMinutes: Math.round(totals.totalSeconds / 60),
      byType: byType.map((item) => ({
        type: item._id,
        sessions: item.sessions,
        questions: item.questions,
        minutes: Math.round(item.seconds / 60),
      })),
    });
  } catch (error) {
    console.error("Progress error:", error.message);
    return res.status(500).json({
      message: "Unable to load progress data.",
    });
  }
});

/* GET /api/interviews/history */
router.get("/history", async (req, res) => {
  try {
    const sessions = await Interview.find({
      userId: req.userId,
    })
      .select("type config questions durationSeconds evaluation evaluationStatus completedAt createdAt")
      .sort({ completedAt: -1, createdAt: -1 })
      .lean();

    return res.json({ sessions });
  } catch (error) {
    console.error("Interview history error:", error.message);

    return res.status(500).json({
      message: "Unable to load interview history.",
    });
  }
});



// Generate the next conversational interview question. The provider key stays on the server.

router.post(["/first-question", "/next-question"], async (req,res) => {
  const {type, currentQuestion, answer, history = [], config, resumeId} = req.body || {};
  let settings;
  try { settings = normalizeConfig(type,config); } catch(e) { return res.status(400).json({message:e.message}); }
  const first = req.path === '/first-question';
  if(type==='Technical'&&!settings.domains.length&&!settings.customSubject)return res.status(400).json({message:'Select at least one technical subject.'});
  const valid = x => x && typeof x.question==='string' && x.question.length<=1000 && typeof x.answer==='string' && x.answer.length<=10000;
  if (!Array.isArray(history)||history.length>20||!history.every(valid)||(!first&&!valid({question:currentQuestion,answer}))) return res.status(400).json({message:'Invalid interview context.'});
  if (!ai.configured()) return res.status(503).json({message:'Configure an AI provider on the server.'});
  try {
    let resumeText='';
    if(resumeId){if(!mongoose.isValidObjectId(resumeId))return res.status(400).json({message:'Invalid resume ID.'});const resume=await ResumeReview.findOne({_id:resumeId,userId:req.userId}).select('extractedText');if(!resume)return res.status(404).json({message:'Resume not found.'});resumeText=resume.extractedText||'';}
    const old = [...history.map(x=>x.question), ...(first?[]:[currentQuestion])];
    const normalize = x=>x.toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
    for(let attempt=0;attempt<2;attempt++){
      const result=await ai.generate('Act as a professional interviewer. Ask exactly one concise question, ending in a question mark. Follow configuration, experience, selected subjects and enabled question styles. Adapt difficulty to actual answers. Ask clarification or follow-up when useful, otherwise cover a new topic; never repeat questions. For HR use behavioral, teamwork, client meetings, minutes of meeting, project delays and workplace scenarios as appropriate. For technical ask concepts, coding, debugging, complexity, or practical scenarios only as enabled. Do not invent resume facts. Return JSON {"question":"..."}.',{type,settings,history:history.slice(-4).map(x=>({question:x.question,answer:x.answer.slice(0,1200)})),latest:first?null:{question:currentQuestion,answer:answer.slice(0,2500)},resumeText:resumeText.slice(0,5000),avoid:old,attempt},{timeout:30000,retries:2});
      const q=typeof result.question==='string'?result.question.trim().replace(/^(?:question\s*\d*\s*[:.]\s*)/i,''):'';
      if(q.length>0&&q.length<=500&&(q.match(/\?/g)||[]).length<=1&&!old.some(x=>normalize(x)===normalize(q)))return res.json({question:q});
    }
    throw new Error('AI did not return a unique question.');
  } catch(e){console.warn('Interview question failed:',e.message);return res.status(e.statusCode||502).json({message:e.statusCode?e.message:'AI returned an invalid or repeated question. Please retry.'});}
});

// Retry feedback on an already saved, owned session; do not create duplicate sessions.
const evaluating = new Set();
router.post('/:id/retry-evaluation', async (req,res)=>{
  if(!mongoose.isValidObjectId(req.params.id))return res.status(400).json({message:'Invalid session ID.'});
  const key=String(req.params.id);
  if(evaluating.has(key))return res.status(409).json({message:'Evaluation already in progress. Refresh history shortly.'});
  evaluating.add(key);
  try {
    const session=await Interview.findOne({_id:key,userId:req.userId});
    if(!session)return res.status(404).json({message:'Session not found.'});
    if(!ai.configured())return res.status(503).json({message:'Configure the selected AI provider first.'});
    if(session.evaluationStatus==='completed'&&session.evaluation)return res.json({session});
    try {
      session.evaluation=await evaluateInterview(session.type,session.questions,session.config);
      session.evaluationStatus='completed';await session.save();return res.json({session});
    } catch(e){console.error('Report retry failed:',e.message);session.evaluationStatus='failed';await session.save();return res.status(e.statusCode||502).json({message:e.statusCode?e.message:'Report generation failed. Your answers are safe. Check the backend terminal and retry.'});}
  } catch(e){console.error('Retry evaluation error:',e.message);return res.status(500).json({message:'Unable to load or update this session.'});}
  finally{evaluating.delete(key);}
});

// Save an actually completed practice session for the signed-in user.
router.post("/", async (req, res) => {
  try {
    const { type, questions, durationSeconds, config } = req.body || {};
    let settings; try { settings = normalizeConfig(type, config); } catch(e) { return res.status(400).json({message:e.message}); }
    const allowedTypes = ["HR", "Technical", "Communication"];

    if (!allowedTypes.includes(type)) {
      return res.status(400).json({ message: "Choose a valid interview type." });
    }

    if (!Array.isArray(questions) || questions.length < 1 || questions.length > 20) {
      return res.status(400).json({ message: "The session must include 1–20 answered questions." });
    }

    const cleanedQuestions = [];
    for (const item of questions) {
      if (
        !item ||
        typeof item.question !== "string" ||
        !item.question.trim() ||
        typeof item.answer !== "string" ||
        !item.answer.trim()
      ) {
        return res.status(400).json({ message: "Please answer every question before finishing." });
      }

      if (item.question.length > 1000 || item.answer.length > 10000) {
        return res.status(400).json({ message: "A question or answer is too long." });
      }

      cleanedQuestions.push({ question: item.question.trim(), answer: item.answer.trim() });
    }

    const parsedDuration = Number(durationSeconds);
    const safeDuration = Number.isFinite(parsedDuration)
      ? Math.max(0, Math.min(Math.floor(parsedDuration), 21600))
      : 0;

    // Save answers first. If the AI provider is unavailable, the user's practice
    // session remains saved instead of being lost.
    const session = await Interview.create({
      userId: req.userId,
      type,
      questions: cleanedQuestions,
      config: settings,
      durationSeconds: safeDuration,
      evaluationStatus: "not_configured",
      completedAt: new Date(),
    });

    if (ai.configured()) {
      try {
        session.evaluation = await evaluateInterview(type, cleanedQuestions, settings);
        session.evaluationStatus = "completed";
        await session.save();
      } catch (evaluationError) {
        console.error("AI interview evaluation failed:", evaluationError.message);
        session.evaluationStatus = "failed";
        try {
          await session.save();
        } catch (saveError) {
          console.error("Could not update evaluation status:", saveError.message);
        }
      }
    }

    const responseMessage = session.evaluationStatus === "completed"
      ? "Practice session saved and evaluated successfully."
      : session.evaluationStatus === "failed"
        ? "Practice session saved, but AI evaluation could not be completed."
        : "Practice session saved. Configure an AI provider to enable AI feedback.";

    return res.status(201).json({
      message: responseMessage,
      session: {
        id: session._id,
        type: session.type,
        questionCount: session.questions.length,
        durationSeconds: session.durationSeconds,
        completedAt: session.completedAt,
        evaluationStatus: session.evaluationStatus,
        evaluation: session.evaluation || null,
      },
    });
  } catch (error) {
    console.error("Save interview session error:", error.message);
    return res.status(500).json({ message: "Unable to save this practice session." });
  }
});

module.exports = router;
