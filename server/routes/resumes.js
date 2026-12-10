const express = require("express");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const multer = require("multer");
const pdfParse = require("pdf-parse");
const mammoth = require("mammoth");
const User = require("../models/User");
const ResumeReview = require("../models/ResumeReview");

const router = express.Router();
const ai = require("../services/ai/aiProvider");
const MAX_FILE_SIZE = 5 * 1024 * 1024;

async function authenticateToken(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ message: "Authentication required. Please log in." });
  }
  if (!process.env.JWT_SECRET) {
    return res.status(500).json({ message: "Server authentication is not configured." });
  }

  try {
    const decoded = jwt.verify(authHeader.slice("Bearer ".length), process.env.JWT_SECRET);
    if (!decoded.userId || !mongoose.isValidObjectId(decoded.userId)) {
      return res.status(401).json({ message: "Invalid session. Please log in again." });
    }
    if (!(await User.exists({ _id: decoded.userId }))) {
      return res.status(401).json({ message: "Account not found. Please log in again." });
    }
    req.userId = decoded.userId;
    return next();
  } catch {
    return res.status(401).json({ message: "Session expired or invalid. Please log in again." });
  }
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_SIZE, files: 1 },
  fileFilter: (_req, file, callback) => {
    const extension = file.originalname.toLowerCase().split(".").pop();
    if (extension === "pdf" || extension === "docx") return callback(null, true);
    return callback(new Error("Unsupported file type. Upload a PDF or DOCX resume."));
  },
});

function parseUpload(req, res, next) {
  upload.single("resume")(req, res, (error) => {
    if (!error) return next();
    if (error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE") {
      return res.status(413).json({ message: "The resume is too large. Maximum file size is 5 MB." });
    }
    if (error instanceof multer.MulterError) {
      return res.status(400).json({ message: "Please upload one PDF or DOCX file." });
    }
    return res.status(400).json({ message: error.message || "Unable to upload this file." });
  });
}

function safeString(value, fallback, maxLength = 700) {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, maxLength) : fallback;
}

function safeList(value, fallback, maxLength = 700) {
  if (!Array.isArray(value)) return fallback;
  const cleaned = value
    .filter((item) => typeof item === "string" && item.trim())
    .slice(0, 8)
    .map((item) => item.trim().slice(0, maxLength));
  return cleaned.length ? cleaned : fallback;
}

async function extractResumeText(file) {
  const extension = file.originalname.toLowerCase().split(".").pop();
  if (extension === "pdf") {
    if(file.buffer.subarray(0,5).toString()!=="%PDF-")throw new Error("Invalid PDF signature");
    const parsed = await pdfParse(file.buffer);
    return parsed.text || "";
  }
  if(file.buffer.subarray(0,2).toString()!=="PK")throw new Error("Invalid DOCX signature");
  const parsed = await mammoth.extractRawText({ buffer: file.buffer });
  return parsed.value || "";
}

const reportLists=['skillsFound','strengths','improvements','missingSections','projectFeedback','formattingIssues','weakBullets','sectionAnalysis','improvedBullets','recommendedSkills','recommendedStructure'];
const reportSchema={type:'object',properties:{score:{type:'number',minimum:0,maximum:100},atsReadiness:{type:'string',enum:['weak','moderate','good']},summary:{type:'string'},rewrittenSummary:{type:'string'},...Object.fromEntries(reportLists.map(k=>[k,{type:'array',items:{type:'string'}}]))},required:['score','atsReadiness','summary','rewrittenSummary',...reportLists]};
function validateResumeReport(result){
 if(typeof result.score!=='number'||!Number.isFinite(result.score)||result.score<0||result.score>100||!['weak','moderate','good'].includes(result.atsReadiness)||typeof result.summary!=='string'||!result.summary.trim()||typeof result.rewrittenSummary!=='string')throw new Error('Invalid resume report.');
 const review={score:Math.round(result.score),atsReadiness:result.atsReadiness,summary:safeString(result.summary,'',3000),rewrittenSummary:safeString(result.rewrittenSummary,'',3000)};
 for(const k of reportLists){if(!Array.isArray(result[k])||result[k].some(x=>typeof x!=='string'))throw new Error('Incomplete resume report.');review[k]=safeList(result[k],[],k==='skillsFound'?300:k==='missingSections'?500:700);}
 return review;
}
async function analyzeResume(resumeText,targetJob) {
 const prompt='Review actual resume text for ATS readability (estimate only), structure, formatting observable from extracted text, education, skills, projects, experience, certifications, achievements, grammar and bullet points, and target job fit. Do not infer layout that cannot be seen. Never fabricate qualifications, numerical metrics, experience or achievements. Return a JSON object with every field in this schema: '+JSON.stringify(reportSchema)+'. Each list contains concise strings (use an empty list when not applicable); recommended skills must distinguish actual evidence from suggestions to learn. Limit each list to 5 concise entries.';
 for(let attempt=0;attempt<2;attempt++){
   try{return validateResumeReport(await ai.generate(prompt,{resumeText,targetJob},{schema:reportSchema,retries:attempt===0?1:0}));}
   catch(error){if(error.statusCode||attempt===1)throw error;console.warn('Resume report format invalid; retrying once.');}
 }
}

router.use(authenticateToken);
router.use(require("../services/aiRateLimit"));

router.post("/analyze", parseUpload, async (req, res) => {
  if (!req.file) return res.status(400).json({ message: "Choose a PDF or DOCX resume first." });

  try {
    let resumeText;
    try {
      resumeText = await extractResumeText(req.file);
    } catch (error) {
      console.error("Resume text extraction error:", error.message);
      return res.status(400).json({ message: "Could not read this file. Try a text-based PDF or a valid DOCX document." });
    }

    const normalizedText = resumeText.replace(/\u0000/g, " ").trim();
    if (normalizedText.length < 80) {
      return res.status(400).json({ message: "Very little readable text was found. If this is a scanned/image-only PDF, upload a text-based PDF or DOCX instead." });
    }

    const targetJob = typeof req.body.targetJob === "string" ? req.body.targetJob.trim().slice(0,1000) : "";
    if(normalizedText.length>20000)return res.status(400).json({message:"Resume text exceeds 20,000 characters. Upload a shorter resume."});
    let evaluation;
    try {
      evaluation = await analyzeResume(normalizedText,targetJob);
    } catch (error) {
      console.error("AI resume evaluation failed:", error.statusCode ? error.message : "Invalid response format");
      return res.status(error.statusCode || 502).json({ message: error.statusCode ? error.message : "AI could not return a valid resume report. Retry." });
    }

    // Store extracted text for opt-in personalization and editing; never store original binary.
    const saved = await ResumeReview.create({
      userId: req.userId,
      filename: req.file.originalname.slice(0, 255),
      ...evaluation,
      extractedText: normalizedText, targetJob,
      evaluatedAt: new Date(),
    });

    return res.status(200).json({
      message: "Resume analyzed successfully.",
      review: { ...saved.toObject(), id:saved._id, extractedText:undefined, userId:undefined },
    });
  } catch (error) {
    console.error("Resume analysis/save error:", error.message);
    return res.status(500).json({ message: "Unable to save the resume review. Check the server terminal and try again." });
  }
});

router.get("/history", async (req, res) => {
  try {
    const reviews = await ResumeReview.find({ userId: req.userId })
      .sort({ evaluatedAt: -1 })
      .limit(20)
      .select("filename score atsReadiness summary skillsFound strengths improvements missingSections projectFeedback rewrittenSummary formattingIssues weakBullets sectionAnalysis improvedBullets recommendedSkills recommendedStructure revisedResume targetJob evaluatedAt")
      .lean();
    return res.json({ reviews });
  } catch (error) {
    console.error("Resume history error:", error.message);
    return res.status(500).json({ message: "Unable to load resume review history." });
  }
});

router.post('/:id/improve',async(req,res)=>{
 if(!mongoose.isValidObjectId(req.params.id))return res.status(400).json({message:'Invalid review ID.'});
 try {const review=await ResumeReview.findOne({_id:req.params.id,userId:req.userId});if(!review)return res.status(404).json({message:'Review not found.'});if(!review.extractedText)return res.status(400).json({message:'Upload this resume again to enable restructuring.'});
 const result=await ai.generate('Restructure the resume into a professional ATS-friendly plain text document. Preserve all actual facts, names, contact information, dates, projects, education and experience. Never invent metrics, skills or achievements. Do not add placeholders as facts. Use clear section headings and concise bullets; order based on experience. Return JSON {"revisedResume":"complete plain text resume"}.',{resumeText:review.extractedText,targetJob:review.targetJob},{retries:1,schema:{type:'object',properties:{revisedResume:{type:'string'}},required:['revisedResume']}});
 if(typeof result.revisedResume!=='string'||!result.revisedResume.trim()||result.revisedResume.length>30000)throw new Error('Invalid revised resume.');review.revisedResume=result.revisedResume;await review.save();return res.json({revisedResume:review.revisedResume});
 }catch(e){return res.status(e.statusCode||502).json({message:e.statusCode?e.message:'Unable to restructure resume. Retry.'});}
});
router.patch('/:id/revised',async(req,res)=>{
 if(!mongoose.isValidObjectId(req.params.id)||typeof req.body?.revisedResume!=='string'||!req.body.revisedResume.trim()||req.body.revisedResume.length>30000)return res.status(400).json({message:'Invalid revised resume.'});
 try{const r=await ResumeReview.findOneAndUpdate({_id:req.params.id,userId:req.userId},{$set:{revisedResume:req.body.revisedResume}},{new:true,runValidators:true});return r?res.json({message:'Revision saved.'}):res.status(404).json({message:'Review not found.'});}catch{return res.status(500).json({message:'Unable to save revision.'});}
});
router.delete('/:id',async(req,res)=>{if(!mongoose.isValidObjectId(req.params.id))return res.status(400).json({message:'Invalid review ID.'});try{const r=await ResumeReview.findOneAndDelete({_id:req.params.id,userId:req.userId});return r?res.json({message:'Review deleted.'}):res.status(404).json({message:'Review not found.'});}catch{return res.status(500).json({message:'Unable to delete review.'});}});

module.exports = router;
module.exports.analyzeResume=analyzeResume;
module.exports.validateResumeReport=validateResumeReport;
