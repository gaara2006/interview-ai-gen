import ResumeGuide from "../components/ResumeGuide";
import ResumeBuilder from "../components/ResumeBuilder";
import { useEffect, useState } from "react";
import DashboardLayout from "../layouts/DashboardLayout";
import { API_URL } from "../config/api";

const API_BASE = `${API_URL}/api/resumes`;
const MAX_FILE_SIZE = 5 * 1024 * 1024;

const bulletList = (items, emptyText = "No items returned.") => {
  if (!Array.isArray(items) || items.length === 0) {
    return <p className="text-sm text-slate-400">{emptyText}</p>;
  }

  return (
    <ul className="list-disc space-y-2 pl-5 text-slate-200">
      {items.map((item, index) => (
        <li key={`${index}-${item}`}>{item}</li>
      ))}
    </ul>
  );
};

const Resume = () => {
  const [tab,setTab]=useState("review");
  const [role,setRole]=useState("Software Developer");
  const [level,setLevel]=useState("Fresher");
  const [template,setTemplate]=useState("Classic");
  const [targetJob,setTargetJob]=useState('');
  const [history,setHistory]=useState([]);
  const [draft,setDraft]=useState('');
  const [revisionBusy,setRevisionBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [file, setFile] = useState(null);
  const [review, setReview] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(()=>{const controller=new AbortController();fetch(`${API_BASE}/history`,{headers:{Authorization:`Bearer ${localStorage.getItem('token')}`},signal:controller.signal}).then(r=>r.ok?r.json():null).then(d=>{if(d)setHistory(d.reviews||[]);}).catch(()=>{});return()=>controller.abort();},[]);
  const revise=async(action)=>{setError('');setMessage('');setRevisionBusy(true);try{const id=review.id||review._id;const response=await fetch(`${API_BASE}/${id}/${action==='improve'?'improve':'revised'}`,{method:action==='improve'?'POST':'PATCH',headers:{Authorization:`Bearer ${localStorage.getItem('token')}`,'Content-Type':'application/json'},body:JSON.stringify(action==='improve'?{}:{revisedResume:draft})});const data=await response.json();if(!response.ok)throw new Error(data.message);const updated=action==='improve'?data.revisedResume:draft;setDraft(updated);setReview(r=>({...r,revisedResume:updated}));setHistory(h=>h.map(r=>(r.id||r._id)===id?{...r,revisedResume:updated}:r));setMessage(action==='improve'?'Review the AI rewrite for factual accuracy before using it.':'Revision saved.');}catch(e){setError(e.message);}finally{setRevisionBusy(false);}};
  const printResume=()=>{const w=window.open('','_blank');if(!w){setError('Allow pop-ups to print your resume.');return;}w.document.title='Revised resume';const style=w.document.createElement('style');style.textContent='@page{size:A4;margin:18mm}body{font:11pt Arial,sans-serif;color:#111}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;line-height:1.45}';w.document.head.append(style);const pre=w.document.createElement('pre');pre.textContent=draft;w.document.body.append(pre);w.focus();w.print();};
  const deleteReview=async()=>{if(!window.confirm('Delete this review and its stored resume text?'))return;setError('');setRevisionBusy(true);try{const id=review.id||review._id;const r=await fetch(`${API_BASE}/${id}`,{method:'DELETE',headers:{Authorization:`Bearer ${localStorage.getItem('token')}`}});if(!r.ok)throw new Error('Unable to delete review.');setHistory(h=>h.filter(x=>(x.id||x._id)!==id));setReview(null);setDraft('');}catch(e){setError(e.message);}finally{setRevisionBusy(false);}};
  const handleFileChange = (event) => {
    const selected = event.target.files?.[0] || null;
    setReview(null);
    setDraft('');
    setError("");

    if (!selected) {
      setFile(null);
      return;
    }

    const extension = selected.name.toLowerCase().split(".").pop();
    if (!["pdf", "docx"].includes(extension)) {
      setFile(null);
      event.target.value = "";
      setError("Please upload your resume as a PDF or DOCX file. Images such as WEBP/JPG are not supported yet.");
      return;
    }

    if (selected.size > MAX_FILE_SIZE) {
      setFile(null);
      event.target.value = "";
      setError("The file is too large. Please choose a resume under 5 MB.");
      return;
    }

    setFile(selected);
  };

  const handleAnalyze = async (event) => {
    event.preventDefault();
    setError("");
    setReview(null);
    setDraft('');

    if (!file) {
      setError("Choose a PDF or DOCX resume first.");
      return;
    }

    const token = localStorage.getItem("token");
    if (!token) {
      setError("Your login session was not found. Please log in again.");
      return;
    }

    const formData = new FormData();
    formData.append("resume", file);
    formData.append("targetJob",targetJob);

    setLoading(true);
    try {
      const response = await fetch(`${API_BASE}/analyze`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });

      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload.message || `Resume analysis failed (HTTP ${response.status}).`);
      }
      if (!payload.review) {
        throw new Error("The server did not return an analysis result. Please check the backend route.");
      }

      setReview(payload.review);
      setHistory(h=>[payload.review,...h]);
    } catch (requestError) {
      setError(requestError.message || "Unable to analyze the resume. Check that the backend is running.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <DashboardLayout>
      <div className="space-y-6 pb-8">
        <div>
          <h1 className="text-3xl font-bold text-white">Resume Review</h1>
          <p className="mt-3 text-slate-400">Build, review and improve a professional resume.</p>
        </div>

        <nav aria-label="Resume workspace" className="flex flex-wrap gap-2">{[['review','AI resume review'],['builder','Create resume'],['guide','Professional resume guide']].map(([key,label])=><button key={key} aria-pressed={tab===key} onClick={()=>setTab(key)} className={`rounded-lg px-4 py-3 text-sm font-semibold ${tab===key?'bg-violet-600':'border border-slate-700 bg-slate-900'}`}>{label}</button>)}</nav>
        <div hidden={tab!=='builder'}><ResumeBuilder role={role} setRole={setRole} level={level} setLevel={setLevel} template={template} setTemplate={setTemplate}/></div>
        {tab==='guide'&&<ResumeGuide onUseTemplate={example=>{setRole(example.role);setLevel(example.level);setTemplate(example.template);setTab('builder');}}/>}
        <div hidden={tab!=='review'} className="space-y-6">
        <form onSubmit={handleAnalyze} className="rounded-2xl border border-slate-700 bg-slate-800 p-6 sm:p-8">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
            <div className="flex-1 space-y-2">
              <label htmlFor="resume-file" className="block text-sm font-medium text-slate-200">Resume file (PDF or DOCX, max 5 MB)</label>
              <input
                id="resume-file"
                type="file"
                accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                onChange={handleFileChange}
                disabled={loading}
                className="block w-full cursor-pointer rounded-lg border border-slate-600 bg-slate-900 p-3 text-sm text-slate-200 file:mr-4 file:rounded-md file:border-0 file:bg-slate-700 file:px-3 file:py-2 file:text-slate-100 hover:file:bg-slate-600"
              />
              {file && <p className="text-sm text-slate-400">Selected: {file.name} ({(file.size / 1024).toFixed(0)} KB)</p>}
            </div>
            <button
              type="submit"
              disabled={loading}
              className="rounded-xl bg-violet-600 px-6 py-3 font-semibold text-white transition hover:bg-violet-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {loading ? "Analyzing resume..." : "Analyze Resume"}
            </button>
          </div>

          <label className="mt-4 block text-sm text-slate-300">Target role or job requirements (optional)<textarea maxLength={1000} value={targetJob} onChange={e=>setTargetJob(e.target.value)} className="mt-2 block w-full rounded-lg border border-slate-600 bg-slate-900 p-3" /></label>
          <p className="mt-4 text-xs leading-5 text-slate-400">Your file is processed by the backend for analysis. Extracted resume text is stored with your account for optional personalization and editing. You can delete saved reviews. Do not upload documents containing information you do not want sent to the configured AI provider.</p>
          {error && <div role="alert" className="mt-5 rounded-lg border border-red-700 bg-red-950/40 p-4 text-sm text-red-200"><p className="font-medium">{error}</p>{/HTTP (400|401|402|403|404|408|429|5\d\d)|AI provider|network error|backend key|selected AI provider|valid resume report/i.test(error)&&<div className="mt-2 space-y-2 text-xs leading-relaxed text-red-100"><p>Your selected file stays available. Check the backend AI configuration or provider availability, then try Analyze Resume again. No score is generated when AI fails.</p><p>For local development, run <code className="break-all rounded bg-black/30 px-1">node server/scripts/check-ai.cjs</code> from the project root. Do not share API keys.</p><button type="button" onClick={()=>setTab('builder')} className="rounded-md border border-red-300/40 px-3 py-2">Continue with the resume builder</button></div>}</div>}
        </form>

        {history.length>0&&<div className="rounded-xl border border-slate-700 p-4"><label className="block text-sm text-slate-300">Saved resume reviews<select className="mt-2 block w-full rounded-lg bg-slate-900 p-2" value={review?.id||review?._id||''} onChange={e=>{const r=history.find(x=>(x.id||x._id)===e.target.value);setReview(r||null);setDraft(r?.revisedResume||'');setMessage('');}} disabled={loading||revisionBusy}><option value="">Choose a review</option>{history.map(r=><option key={r.id||r._id} value={r.id||r._id}>{r.filename} — {r.score}/100</option>)}</select></label></div>}
        {review && (
          <section className="space-y-5 rounded-2xl border border-slate-700 bg-slate-800 p-6 sm:p-8" aria-live="polite">
            <div className="flex flex-col gap-4 border-b border-slate-700 pb-5 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-sm text-slate-400">Resume analyzed</p>
                <h2 className="mt-1 text-xl font-bold text-white">{review.filename}</h2>
                <p className="mt-2 text-slate-300">{review.summary}</p>
              </div>
              <div className="min-w-32 rounded-xl border border-violet-500/40 bg-slate-900 p-4 text-center">
                <p className="text-sm text-slate-400">Resume score</p>
                <p className="text-3xl font-bold text-violet-400">{review.score}<span className="text-base text-slate-400">/100</span></p>
                <p className="mt-1 text-xs capitalize text-slate-300">ATS readiness: {review.atsReadiness}</p>
              </div>
            </div>

            <div className="grid gap-5 md:grid-cols-2">
              <div className="rounded-xl border border-slate-700 bg-slate-900/70 p-5">
                <h3 className="mb-3 font-semibold text-white">Skills identified</h3>
                {bulletList(review.skillsFound, "No specific skills identified.")}
              </div>
              <div className="rounded-xl border border-slate-700 bg-slate-900/70 p-5">
                <h3 className="mb-3 font-semibold text-white">Strengths</h3>
                {bulletList(review.strengths)}
              </div>
              <div className="rounded-xl border border-slate-700 bg-slate-900/70 p-5">
                <h3 className="mb-3 font-semibold text-white">What to improve</h3>
                {bulletList(review.improvements)}
              </div>
              <div className="rounded-xl border border-slate-700 bg-slate-900/70 p-5">
                <h3 className="mb-3 font-semibold text-white">Missing or weak sections</h3>
                {bulletList(review.missingSections, "No major missing sections identified.")}
              </div>
            </div>

            <div className="rounded-xl border border-slate-700 bg-slate-900/70 p-5">
              <h3 className="mb-3 font-semibold text-white">Project and impact suggestions</h3>
              {bulletList(review.projectFeedback, "No project-specific suggestions returned.")}
            </div>

            {review.rewrittenSummary && (
              <div className="rounded-xl border border-violet-500/30 bg-violet-950/20 p-5">
                <h3 className="mb-3 font-semibold text-violet-200">Suggested professional summary</h3>
                <p className="whitespace-pre-wrap leading-7 text-slate-200">{review.rewrittenSummary}</p>
              </div>
            )}
            <div className="grid gap-4 md:grid-cols-2">{[['formattingIssues','Formatting / readability'],['weakBullets','Weak bullet points'],['sectionAnalysis','Section analysis'],['improvedBullets','Improved bullets'],['recommendedSkills','Skills recommendations'],['recommendedStructure','Suggested structure']].map(([key,label])=>review[key]?.length>0&&<div key={key} className="rounded-xl bg-slate-900 p-4"><h3 className="mb-2 font-semibold">{label}</h3>{bulletList(review[key])}</div>)}</div>
            <div className="space-y-3 rounded-xl border border-violet-500/30 p-4"><h3 className="font-bold">Improve My Resume</h3><div className="flex flex-wrap gap-3"><button disabled={revisionBusy} onClick={()=>revise('improve')} className="rounded-lg bg-violet-600 px-4 py-2">{revisionBusy?'Working…':'Generate revised resume'}</button><button disabled={revisionBusy} onClick={deleteReview} className="rounded-lg border border-red-700 px-4 py-2 text-red-300">Delete review</button></div>{draft&&<><label className="block text-sm">Editable resume<textarea value={draft} onChange={e=>setDraft(e.target.value)} maxLength={30000} rows={18} className="mt-2 block w-full rounded-lg bg-slate-950 p-3 font-mono text-sm"/></label><div className="flex flex-wrap gap-3"><button disabled={revisionBusy} onClick={()=>revise('save')} className="rounded-lg bg-violet-600 px-4 py-2">Save edits</button><button onClick={printResume} className="rounded-lg border border-slate-600 px-4 py-2">Print / Save as PDF</button></div></>}{message&&<p role="status" className="text-emerald-300">{message}</p>}</div>
            <p className="text-xs text-slate-500">AI feedback is an estimate to guide improvements, not a guarantee of ATS ranking or selection.</p>
          </section>
        )}
        </div>
      </div>
    </DashboardLayout>
  );
};

export default Resume;
