const subjects=['C','C++','Java','Python','JavaScript','DSA','DBMS','Operating Systems','Computer Networks','Computer Architecture','Software Engineering','HTML/CSS/JavaScript','React','Node.js','Full Stack Development','Backend Development','Frontend Development','SQL','Machine Learning','AI','Cloud Computing','Cybersecurity'];
const hrTypes=['Fresher','Experienced','Behavioral','Managerial','Workplace Scenario','Client-facing'];
function normalizeConfig(type, raw={}) {
 if (!['HR','Technical'].includes(type)) throw new Error('Choose HR or Technical.');
 if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid configuration.');
 const choice=(v,allowed,def)=>{if(v===undefined)return def;if(!allowed.includes(v))throw new Error('Invalid interview option.');return v;};
 const integer=(v,min,max,def)=>{if(v===undefined)return def;if(!Number.isInteger(v)||v<min||v>max)throw new Error('Invalid duration or question count.');return v;};
 const string=(v,max)=>{if(v===undefined)return '';if(typeof v!=='string'||v.length>max)throw new Error('Invalid interview text.');return v.trim();};
 const domains=raw.domains??[];if(!Array.isArray(domains)||domains.length>subjects.length||domains.some(d=>!subjects.includes(d)))throw new Error('Invalid subjects.');
 const config={hrType:choice(raw.hrType,hrTypes,'Fresher'),domains:type==='Technical'?[...new Set(domains)]:[],customSubject:type==='Technical'?string(raw.customSubject,120):'',experience:choice(raw.experience,['Fresher','Junior','Mid-level','Senior'],'Fresher'),difficulty:choice(raw.difficulty,['Easy','Medium','Hard'],'Medium'),durationMinutes:integer(raw.durationMinutes,1,60,15),questionCount:integer(raw.questionCount,1,20,8),answerMode:choice(raw.answerMode,['voice','typed'],'voice'),coding:raw.coding===true,conceptual:raw.conceptual!==false,practical:raw.practical!==false,autoConversation:raw.autoConversation===true};
 if(type==='Technical'&&!config.coding&&!config.conceptual&&!config.practical)throw new Error('Select at least one question style.');
 return config;
}
module.exports={normalizeConfig,subjects,hrTypes};
