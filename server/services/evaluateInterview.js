const ai = require('./ai/aiProvider');
const text=(v,max=3000)=>{if(typeof v!=='string'||!v.trim())throw new Error('Missing AI feedback text.');return v.trim().slice(0,max);};
const list=v=>{if(!Array.isArray(v)||v.some(x=>typeof x!=='string'))throw new Error('Invalid AI feedback list.');return v.slice(0,12).map(x=>x.slice(0,700));};
function validateReport(r,questions){
 if(!Array.isArray(r.answers)||r.answers.length!==questions.length||new Set(r.answers.map(x=>x.questionIndex)).size!==questions.length)throw new Error('Invalid answer indexes.');
 const answers=questions.map((_,i)=>{const a=r.answers.find(x=>x.questionIndex===i);if(!a||typeof a.score!=='number'||!Number.isFinite(a.score)||a.score<0||a.score>10)throw new Error('Invalid answer score.');return {questionIndex:i,score:a.score,feedback:text(a.feedback),strengths:list(a.strengths),improvements:list(a.improvements),improvedAnswer:text(a.improvedAnswer),correct:list(a.correct),missing:list(a.missing),incorrect:list(a.incorrect),studyTopic:text(a.studyTopic,300)};});
 const communication={};for(const k of ['clarity','structure','relevance','conciseness','delivery'])communication[k]=text(r.communication?.[k],700);
 return {overallScore:Math.round(10*answers.reduce((s,a)=>s+a.score,0)/answers.length),summary:text(r.summary),strengths:list(r.strengths),improvements:list(r.improvements),answers,communication,roadmap:list(r.roadmap),nextInterview:text(r.nextInterview,300),model:ai.settings().model,evaluatedAt:new Date()};
}
async function evaluateInterview(type,questions,config){
 const prompt='Evaluate actual answers fairly against each exact question. Score 0–10 for accuracy, completeness, relevance, clarity and reasoning; adapt to selected experience. Cite specific evidence from answers in strengths and weaknesses. Sample answers must not invent personal facts. For communication assess only transcript, never facial appearance, emotion or personality; pace is unavailable without audio timing. Provide a concrete practice schedule and next interview. Return JSON {"summary":"...","strengths":[],"improvements":[],"communication":{"clarity":"...","structure":"...","relevance":"...","conciseness":"...","delivery":"..."},"roadmap":[],"nextInterview":"...","answers":[{"questionIndex":0,"score":7,"feedback":"...","strengths":[],"improvements":[],"correct":[],"missing":[],"incorrect":[],"studyTopic":"...","improvedAnswer":"..."}]}. Include exactly one answer object per supplied question, with its zero-based index. Use JSON numbers for scores and indexes, strings for text, and arrays of strings (empty arrays allowed). Keep each feedback and sample answer concise to fit the complete report.';
 const data={type,questions:questions.map(q=>({question:q.question,answer:q.answer})),config};
 for(let attempt=0;attempt<2;attempt++){
   let r;
   try{r=await ai.generate(prompt,data,{timeout:60000});return validateReport(r,questions);}
   catch(e){if(e.statusCode||attempt===1)throw e;console.warn('AI report format invalid; retrying once:',e.message);}
 }
}
module.exports=evaluateInterview;module.exports.validateReport=validateReport;
