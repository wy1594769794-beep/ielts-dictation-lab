import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles.css";

// A cached iOS tab can remain alive across releases. Check on resume as
// well as navigation, without reloading a first installation during an import.
if ("serviceWorker" in navigator) {
  const sw=navigator.serviceWorker;
  sw.addEventListener("message",event=>{
    if(event.data?.kind==="lab-update-check")event.ports[0]?.postMessage("ready");
  });
  let controlled=!!sw.controller;
  let pending=false;
  const refresh=()=>{
    if(pending&&!document.querySelector('[role="dialog"], .dictation-stage')){
      pending=false;
      window.location.reload();
    }
  };
  sw.addEventListener("controllerchange",()=>{
    if(controlled)pending=true;
    controlled=true;
    refresh();
  });
  let lastCheck=0;
  const update=()=>{
    refresh();
    if(navigator.onLine&&Date.now()-lastCheck>30000){
      lastCheck=Date.now();
      void sw.getRegistration().then(reg=>reg?.update()).catch(()=>{});
    }
  };
  window.addEventListener("pageshow",update);
  window.addEventListener("online",update);
  window.addEventListener("hashchange",update);
  document.addEventListener("visibilitychange",()=>{if(!document.hidden)update()});
  window.setInterval(()=>{if(pending)refresh()},3000);
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
