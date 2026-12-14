const $=s=>document.querySelector(s), player=new Audio();
let queue=[],active;
function play(b){
 player.pause();active?.classList.remove("active");active=b;
 if(!b){$("#msg").textContent="";return}
 player.src=b.dataset.path;b.classList.add("active");$("#msg").textContent=b.title;
 player.play().catch(()=>{$("#msg").textContent="请再次点按播放"});
}
player.onended=()=>{const b=queue.shift();play(b);if(b)b.scrollIntoView({block:"center"})};
$("#stop").onclick=()=>{queue=[];play(null)};
$("#next").onclick=()=>{queue=[...document.querySelectorAll("section:not([hidden]) button.us")];play(queue.shift())};
$("input").oninput=e=>{for(const s of document.querySelectorAll("section"))s.hidden=!s.dataset.term.includes(e.target.value.toLowerCase())};
fetch("ATTRIBUTIONS.json").then(r=>r.json()).then(records=>{
 for(const a of records){
  let s=document.getElementById(a.id);
  if(!s){s=document.createElement("section");s.id=a.id;s.dataset.term=a.id+" "+a.term;
    const h=document.createElement("strong");h.textContent=a.id.slice(-3)+" · "+a.term+" "+(a.pos||"")+" · Needs Review";s.append(h);$("main").append(s)}
  const row=document.createElement("article"),b=document.createElement("button"),copy=document.createElement("span");
  b.textContent="▶ "+a.label;b.title=a.term+" · "+a.label;b.className=a.label.toLowerCase();b.dataset.path="../"+a.path;
  b.onclick=()=>{queue=[];play(b)};
  copy.textContent=a.ipa||"";
  const small=document.createElement("small");small.textContent="起音 "+a.onsetMs+" ms · 有效声段 "+a.spanMs+" ms · ";
  const source=document.createElement("a");source.href=a.source;source.textContent=a.voice;small.append(source);
  if(a.author){const license=document.createElement("a");license.textContent=" CC "+a.lic.toUpperCase();license.href="https://creativecommons.org/licenses/"+a.lic+"/";small.append(license)}
  copy.append(small);row.append(b,copy);s.append(row)
 }
}).catch(()=>$("#msg").textContent="审核清单加载失败，请刷新");
