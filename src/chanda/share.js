import { asText, eventTitle, money } from "./ledger.js";

const $ = id => document.getElementById(id);

function picture(names) {
  const canvas = document.createElement("canvas");
  const columns = names.length > 10 ? 2 : 1;
  const lines = Math.ceil(names.length / columns);
  const titleHeight = 140;
  const width = columns * 1000, height = 224 + lines * 94;
  const scale = Math.min(1, 12000 / (height + titleHeight));
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil((height + titleHeight) * scale);
  const ctx = canvas.getContext("2d");
  ctx.scale(scale,scale);
  function box(color, x, y, w, h) {
    ctx.fillStyle = color;
    ctx.fillRect(x,y,w,h);
  }
  function label(value, x, y, size, color, align = "left", limit = 950, weight = 700) {
    ctx.fillStyle = color;
    ctx.font = weight + " " + size + "px Arial,Chanda,sans-serif";
    ctx.textAlign = align;
    ctx.fillText(value, x, y, limit);
  }
  box("#fafaf6",0,0,width,height + titleHeight);
  label(eventTitle,36,66,columns === 2 ? 62 : 54,"#242421","left",width-72);
  label("31 డిసెంబర్ 2026",36,117,36,"#92452f");
  ctx.translate(0,titleHeight);
  box("#242421",0,0,width,108);
  for (let col = 0; col < columns; col++) {
    const x = col * 1000;
    label("క్ర.సం.",x+22,65,41,"white");
    label("పేరు",x+151,68,49,"white");
    label("చందా",x+970,68,49,"white","right");
    for (let line = 0; line < lines; line++) {
      const i = col * lines + line, y = 108 + line * 94;
      if (i >= names.length) break;
      if (line % 2) box("#efefe8",x,y,1000,94);
      label(i+1,x+42,y+64,43,"#63635d");
      label(names[i],x+151,y+62,54,"#242421","left",650,400);
      label(money(1),x+970,y+63,50,"#983623","right");
    }
  }
  if (columns === 2) box("#deded5",998,0,4,height);
  box("#242421",0,height-116,width,116);
  label("మొత్తం చందా",36,height-40,50,"white","left",624);
  label(money(names.length),width-35,height-38,62,"#ffbf9f","right",304);
  return canvas.toDataURL("image/png");
}

export function setupSharing(getNames) {
  const dialog = $("sharing");
  const url = location.origin + "/chanda";
  const message = $("message");
  async function copy(value) {
    try {
      await navigator.clipboard.writeText(value);
      message.textContent = "కాపీ అయింది.";
    } catch {
      $("manual").hidden = false;
      $("manual").value = value;
      $("manual").focus();
      $("manual").select();
      message.textContent = "పై వివరాలు కాపీ చేయండి.";
    }
  }
  $("share").onclick = () => {
    $("native").hidden = !navigator.share;
    $("manual").hidden = $("picturePreview").hidden = true;
    for (const id of ["copyList","print","picture"]) $(id).disabled = !getNames().length;
    message.textContent = "లింక్ తెరిచినవారికి తాజా జాబితా కనిపిస్తుంది.";
    dialog.showModal();
  };
  $("native").onclick = async () => {
    try { await navigator.share({title:eventTitle,url}); }
    catch (e) { if (e.name !== "AbortError") await copy(url); }
  };
  $("copyLink").onclick = () => copy(url);
  $("copyList").onclick = () => copy(asText(getNames()));
  $("print").onclick = () => { dialog.close(); window.print(); };
  $("picture").onclick = async () => {
    try {
      await document.fonts.ready;
      const src = picture(getNames());
      $("picturePreview").src = src;
      $("picturePreview").hidden = false;
      const link = document.createElement("a");
      link.href = src;
      link.download = "Dec31-Chanda.png";
      dialog.append(link);
      link.click();
      link.remove();
      message.textContent = "ఇమేజ్‌పై ఎక్కువసేపు నొక్కి కూడా సేవ్ చేసుకోవచ్చు.";
    } catch { message.textContent = "ఇమేజ్ తయారు కాలేదు. ప్రింట్ లేదా PDF ఎంచుకోండి."; }
  };
}
