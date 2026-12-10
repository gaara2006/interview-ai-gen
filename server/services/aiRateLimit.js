// Per-process, per-authenticated-user AI request limit; use a shared store for multi-instance production.
const buckets = new Map();
function aiRateLimit(req,res,next) {
 if(req.method==='GET')return next();
 const now=Date.now(); for(const [k,v] of buckets)if(v.until<=now)buckets.delete(k);
 const key=String(req.userId);let bucket=buckets.get(key);if(!bucket){bucket={count:0,until:now+60000};buckets.set(key,bucket);}
 if(++bucket.count>30){res.set('Retry-After',String(Math.ceil((bucket.until-now)/1000)));return res.status(429).json({message:'Too many requests. Try again shortly.'});}return next();
}
module.exports=aiRateLimit;
