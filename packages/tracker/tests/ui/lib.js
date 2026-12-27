window.T={w:ms=>new Promise(r=>setTimeout(r,ms)),
 n:()=>document.getElementById('noticeText').textContent,
 e:()=>document.getElementById('emptyText').textContent,
 async until(f,ms=90000){const t=Date.now();while(Date.now()-t<ms){if(f())return true;await T.w(100);}return false;},
 async mark(x,y,box){const c=document.getElementById('canvas'),r=c.getBoundingClientRect(),S=__hc.S;S.view='source';const W=S.info.width*S.info.par,H=S.info.height,k=Math.min(r.width/W,r.height/H),X=r.left+(r.width-W*k)/2+x*W*k,Y=r.top+(r.height-H*k)/2+y*H*k;
  c.dispatchEvent(new MouseEvent('mousedown',{clientX:X,clientY:Y,bubbles:true}));if(box)window.dispatchEvent(new MouseEvent('mousemove',{clientX:X+box[0]*W*k,clientY:Y+box[1]*H*k}));window.dispatchEvent(new MouseEvent('mouseup',{clientX:X,clientY:Y}));await T.w(200);await T.until(()=>!S.busy);},
 async track(){document.getElementById('track').click();await T.w(400);await T.until(()=>__hc.S.st&&__hc.S.st.job&&__hc.S.st.job.state!=='running');await T.w(700);return __hc.S.st.job;},
 async click(id){document.getElementById(id).click();await T.w(300);await T.until(()=>!__hc.S.busy);await T.w(200);}};
