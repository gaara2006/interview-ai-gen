import { useEffect, useState } from 'react';

// Optional, local face-presence check. No identity, emotion or ability inference.
export default function CameraFraming({ videoRef }) {
  const [enabled,setEnabled]=useState(false);
  const [message,setMessage]=useState('');
  const supported=typeof window.FaceDetector==='function';
  useEffect(()=>{
    if(!enabled||!supported)return;
    let stopped=false,busy=false,detector;
    try{detector=new window.FaceDetector({fastMode:true,maxDetectedFaces:2});}catch{return;}
    const sample=async()=>{
      const video=videoRef.current;
      if(busy||!video||video.readyState<2)return;
      busy=true;
      try{
        const faces=await detector.detect(video);
        if(stopped)return;
        if(faces.length!==1){setMessage(faces.length?'More than one face visible':'No face detected · adjust framing');return;}
        const b=faces[0].boundingBox;
        const centered=Math.abs((b.x+b.width/2)/video.videoWidth-.5)<.25&&Math.abs((b.y+b.height/2)/video.videoHeight-.5)<.3;
        setMessage(centered?'Face in frame':'Move toward the center of the frame');
      }catch{if(!stopped)setMessage('Framing detection unavailable on this device');}
      finally{busy=false;}
    };
    const timer=window.setInterval(sample,1000);void sample();
    return()=>{stopped=true;window.clearInterval(timer);};
  },[enabled,supported,videoRef]);
  return <div className="absolute right-2 top-2 max-w-[75%] rounded-lg bg-black/75 p-2 text-xs text-white">
    {supported?<><label className="flex items-center gap-2"><input type="checkbox" checked={enabled} onChange={e=>{setEnabled(e.target.checked);setMessage('Checking framing…');}}/> Local framing check</label>{enabled&&<p className="mt-1" role="status">{message}</p>}</>:<span>Camera preview · auto framing unavailable</span>}
    <p className="mt-1 text-slate-300">Not used for scoring</p>
  </div>;
}
