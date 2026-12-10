// Run from anywhere. Only a synthetic test message goes to the configured AI provider.
require('dotenv').config({path:require('node:path').join(__dirname,'..','.env'),quiet:true});
const ai=require('../services/ai/aiProvider');
(async()=>{
  try{
    const {name,model}=ai.settings();
    console.log('Selected AI provider:',name);
    console.log('Configured model:',/^[\w.\-:/]+$/.test(model)?model:'[missing or invalid]');
    console.log('Key and model configured:',ai.configured()?'yes':'no');
    const result=await ai.generate('Return only a JSON object {"ok":true}.',{test:'InterviewAI connectivity check'},{timeout:20000,schema:{type:'object',properties:{ok:{type:'boolean'}},required:['ok']}});
    if(result.ok!==true)throw new Error('Unexpected diagnostic response.');
    console.log('PASS: AI text and JSON generation work.');
  }catch(error){console.error('FAIL:',error.statusCode?error.message:'AI returned invalid or unexpected JSON.');process.exitCode=1;}
})();
