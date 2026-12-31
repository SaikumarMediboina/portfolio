import { editingEnabled, money, rupees, totals, matches, pageOf, normalize, readBackup, readEntries } from "./ledger.js";
import { setupSharing } from "./share.js";

const $ = id => document.getElementById(id);
const adminPath = location.pathname.replace(/\/+$/, "") === "/chanda/admin";
const adminPage = editingEnabled && adminPath;
if (!editingEnabled && (adminPath || location.hash?.startsWith("#review="))) {
  history.replaceState(null, "", "/chanda");
}
if (editingEnabled && !adminPage) {
  $("adminLink").href = "/chanda/admin";
  $("adminLink").textContent = "అడ్మిన్";
  $("adminLink").hidden = false;
}
// An offline copy can hand off a proposed list in a URL fragment. Discard
// the fragment before sign-in. Only the owner can review and publish it.
let incoming = null;
if (adminPage && location.hash?.startsWith("#review=")) {
  const fragment = location.hash.slice(8);
  history.replaceState(null, "", location.pathname + location.search);
  try {
    if (fragment.length <= 60000) incoming = readEntries(JSON.parse(decodeURIComponent(fragment)));
  } catch {
    // A damaged handoff can still be imported with the regular file picker.
  }
}
const wide = matchMedia("(min-width: 901px)");
const editor = $("editor");
const filter = $("filter");
const storageErrors = {
  admin_setup: "అడ్మిన్ ఖాతా సెటప్ పూర్తికాలేదు.",
  database_setup: "సర్వర్‌లో Firebase సెటప్ తనిఖీ చేయాలి.",
  sign_in: "దయచేసి మీ Google ఖాతాతో మళ్లీ లాగిన్ అవ్వండి.",
  owner_only: "ఈ ఖాతాకు జాబితా మార్చే అనుమతి లేదు.",
  invalid_name: "పేరులో అక్షరాలు మాత్రమే ఇవ్వండి. ఫోన్ నంబరు, UPI వివరాలు వద్దు.",
  invalid_list: "పేర్లు ఉన్న HTML కాపీని ఎంచుకోండి.",
  changed: "జాబితా మారింది. తాజా వివరాలు చూసి మళ్లీ ప్రయత్నించండి.",
  full: "జాబితాలో గరిష్ఠంగా 1,000 పేర్లు చేర్చవచ్చు.",
};
const explain = error => storageErrors[error.message] || "సర్వర్‌ను చేరుకోలేకపోయాం. మళ్లీ ప్రయత్నించండి.";
let state = null;
let currentPage = 1;
let pageCount = 1;
let owner = null;
let big = false;
let editing = null;
let saving = false;
let loading = false;
let generation = 0;

async function api(command, user) {
  const request = {cache:"no-store"};
  if (command) {
    const token = await user.getIdToken();
    request.method = "POST";
    request.headers = {Authorization: "Bearer " + token, "Content-Type": "application/json"};
    request.body = JSON.stringify(command);
  }
  const control = new AbortController();
  const timer = setTimeout(() => control.abort(), 22000);
  try {
    const res = await fetch("/api/chanda", { ...request, signal: control.signal });
    const value = await res.json();
    if (!res.ok) throw Error(value.error || "unavailable");
    if (!Array.isArray(value.names) || !Array.isArray(value.expenses) || !value.version) throw Error("unavailable");
    return value;
  } finally {
    clearTimeout(timer);
  }
}

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function showPages({ page, count, start, rows }, total) {
  currentPage = page;
  pageCount = count;
  $("pages").hidden = count <= 1;
  if (count <= 1) return;
  $("pageRange").textContent = (start + 1) + "–" + (start + rows.length) + " / " + total;
  $("previous").disabled = page === 1;
  $("next").disabled = page === count;
  const numbers = $("pageNumbers");
  const first = Math.max(1, Math.min(page - 1, count - 2));
  numbers.replaceChildren();
  for (let n = first; n <= Math.min(first + 2, count); n++) {
    const button = el("button", n);
    button.type = "button";
    button.setAttribute("aria-label", "పేజీ " + n);
    button.setAttribute("aria-controls", "list");
    if (n === page) button.setAttribute("aria-current", "page");
    button.onclick = () => goToPage(n);
    numbers.append(button);
  }
}

function goToPage(page) {
  if (page < 1 || page > pageCount || page === currentPage) return;
  const focused = $("pages").contains(document.activeElement);
  currentPage = page;
  draw();
  if (focused) $("pageNumbers").querySelector("[aria-current]").focus({ preventScroll: true });
  const tools = document.querySelector(".tools");
  if (tools.getBoundingClientRect().top < 0 || window.innerHeight < 560) {
    tools.scrollIntoView({ block: "start" });
  } else {
    window.scrollTo(0, 0);
  }
}

function showView(print = false) {
  const costs = location.hash === "#expenses";
  $("list").hidden = !print && costs;
  $("pages").hidden = print || costs || pageCount <= 1;
  $("costs").hidden = !print && !costs;
  $("searchBox").hidden = costs;
  $("peopleLink").removeAttribute("aria-current");
  $("costsLink").removeAttribute("aria-current");
  $(costs ? "costsLink" : "peopleLink").setAttribute("aria-current", "page");
}

function drawAccounts() {
  const {names, expenses} = state;
  const {collected, spent, balance} = totals(names, expenses);
  $("total").textContent = rupees(collected);
  $("spent").textContent = $("costTotal").textContent = rupees(spent);
  $("balance").textContent = $("costBalance").textContent = rupees(balance);
  $("peopleCount").textContent = names.length;
  $("costCount").textContent = expenses.length;
  $("costTable").hidden = !expenses.length;
  $("costMessage").hidden = !!expenses.length;
  $("costMessage").textContent = "ఇంకా ఖర్చులు నమోదు కాలేదు.";
  $("costRows").replaceChildren(...expenses.map(({label, amount}, index) => {
    const row = el("tr");
    row.append(el("td", index + 1), el("td", label), el("td", rupees(amount)));
    return row;
  }));
}

function draw(print = false) {
  showView(print);
  const list = $("list");
  const ready = !!state;
  const names = state?.names ?? [];
  $("costs").classList.toggle("large", !print && big);
  if (!print && list.hidden) {
    $("feedback").textContent = "";
    return;
  }
  const search = !print && filter.value.trim();
  const results = matches(names, search || "");
  const slice = pageOf(results, currentPage);
  if (!print) showPages(slice, results.length);
  const visible = print ? results : slice.rows;
  const columns = (print || (wide.matches && !big)) && visible.length > 1 ? 2 : 1;
  const half = Math.ceil(visible.length / columns);
  $("actions").hidden = !owner || !ready;
  $("import").hidden = !!names.length;
  $("hint").textContent = names.length ? "సవరించడానికి పేరుపై నొక్కండి." : "ఇప్పటి జాబితాను లోడ్ చేయడానికి పేర్లు ఉన్న HTML కాపీని ఎంచుకోండి.";
  $("feedback").textContent = search && ready ? results.length + " ఫలితాలు" : "";
  for (const key of ["picture", "copyList", "print"]) $(key).disabled = !names.length;
  list.setAttribute("aria-busy", "false");
  list.className = !print && big ? "large" : columns === 1 ? "single" : "";
  list.replaceChildren();
  if (!results.length) {
    const message = !ready ? "జాబితా అందుబాటులో లేదు." : names.length ? "ఈ పేరుతో ఎవరూ లేరు." : "ఇంకా పేర్లు చేర్చలేదు.";
    list.append(el("p", message, "empty"));
    return;
  }
  for (let i = 0; i < columns; i++) {
    const section = el("div", undefined, "column");
    const head = el("div", undefined, "item head");
    head.append(el("span", "క్ర.సం."), el("span", "పేరు"), el("span", "చందా"));
    section.append(head);
    for (const { name, index } of visible.slice(i * half, (i + 1) * half)) {
      const line = el(owner && !print ? "button" : "div", undefined, "item");
      line.append(el("span", index + 1), el("span", name), el("b", money(1)));
      if (owner && !print) line.onclick = () => openForm("edit", index);
      section.append(line);
    }
    if (i === columns - 1) {
      const sum = el("div", undefined, "sum");
      sum.append(el("span", search ? "ఫలితాల మొత్తం" : "మొత్తం చందా"), el("strong", money(results.length)));
      section.append(sum);
    }
    list.append(section);
  }
}

function accept(value) {
  const changed = state?.version !== value.version;
  state = value;
  $("error").hidden = true;
  if (changed) {
    drawAccounts();
    draw();
  }
}
function report(error) {
  $("error").hidden = false;
  if (!state) $("costMessage").textContent = "ఖర్చుల వివరాలు అందుబాటులో లేవు.";
  $("reason").textContent = explain(error) + (state ? " చివరిగా అందిన జాబితా కనిపిస్తోంది." : "");
}

async function refresh() {
  if (loading || saving || editor.open) return;
  const ticket = generation;
  loading = true;
  $("refresh").disabled = true;
  try {
    const value = await api();
    if (ticket === generation && !editor.open) accept(value);
  } catch (error) {
    if (ticket === generation) {
      report(error);
      if (!state) draw();
    }
  } finally {
    loading = false;
    $("refresh").disabled = false;
  }
}

function openForm(action, index = -1, entries = []) {
  if (!owner || !state || saving) return;
  editing = { action, version: state.version, index, entries, duplicate: null };
  const importing = action === "import";
  $("heading").textContent = importing ? "జాబితా తనిఖీ చేయండి" : action === "add" ? "పేరు చేర్చండి" : "పేరు సవరించండి";
  $("nameField").hidden = importing;
  $("name").required = !importing;
  $("name").value = state.names[index] || "";
  $("delete").hidden = action !== "edit";
  $("submit").textContent = importing ? "జాబితా ప్రచురించు" : "సేవ్ చేయి";
  $("summary").textContent = importing ? "మొత్తం చందా " + money(entries.length) : "చందా " + money(1);
  $("notice").textContent = importing ? "ఇక్కడ చూపిన పేర్లు, చందా వివరాలు లాగిన్ లేకుండా అందరికీ కనిపిస్తాయి." : "";
  $("preview").replaceChildren(...entries.map(n => el("li", n)));
  $("preview").hidden = !importing;
  editor.showModal();
  if (!importing) $("name").focus();
}

$("delete").onclick = () => {
  if (!editing || saving) return;
  editing.action = "remove";
  $("heading").textContent = "పేరు తొలగించాలా?";
  $("summary").textContent = state.names[editing.index] + " · " + money(1);
  $("nameField").hidden = true;
  $("name").required = false;
  $("delete").hidden = true;
  $("notice").textContent = "జాబితా నుంచి ఈ పేరు, చందా తొలగిపోతాయి.";
  $("submit").textContent = "అవును, తొలగించు";
};
$("name").oninput = () => {
  if (editing) editing.duplicate = null;
  $("submit").textContent = "సేవ్ చేయి";
  $("notice").textContent = "";
};
$("editForm").onsubmit = async event => {
  event.preventDefault();
  if (!owner || !editing || saving) return;
  const { action, version, index, entries } = editing;
  const command = { action, version };
  if (action === "import") command.entries = entries;
  if (action === "remove" || action === "edit") command.index = index;
  if (action === "add" || action === "edit") {
    const name = $("name").value.split(/\(?\s*VPA\s*:/i)[0].trim();
    if (!name) { $("notice").textContent = "పేరు ఇవ్వండి."; return; }
    if (editing.duplicate !== name && state.names.some((n, i) => i !== index && normalize(n) === normalize(name))) {
      $("notice").textContent = "ఈ పేరు ఇప్పటికే ఉంది. మళ్లీ నమోదు చేయాలా?";
      $("submit").textContent = "అవును, సేవ్ చేయి";
      editing.duplicate = name;
      return;
    }
    command.name = name;
  }
  saving = true;
  generation++;
  const controls = [...editor.querySelectorAll("button,input")];
  controls.forEach(control => { control.disabled = true; });
  $("notice").textContent = "సేవ్ చేస్తున్నాం…";
  let reload = false;
  try {
    const value = await api(command, owner);
    filter.value = "";
    accept(value);
    editor.close();
    $("feedback").textContent = "జాబితా సేవ్ అయింది.";
  } catch (error) {
    if (["changed","owner_only","sign_in"].includes(error.message)) {
      if (error.message !== "changed") {
        owner = null;
        $("identity").textContent = explain(error);
        draw();
      }
      editor.close();
      $("feedback").textContent = explain(error);
      reload = true;
    } else {
      $("notice").textContent = explain(error);
    }
  } finally {
    saving = false;
    controls.forEach(control => { control.disabled = false; });
    if (reload) await refresh();
  }
};
editor.oncancel = e => { if (saving) e.preventDefault(); };
editor.onclose = () => { editing = null; $("preview").replaceChildren(); };
$("add").onclick = () => openForm("add");
$("import").onclick = () => { $("file").value = ""; $("file").click(); };
$("file").onchange = async event => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    if (file.size > 4000000) throw Error("invalid_list");
    const entries = readBackup(await file.text());
    if (state && state.names.length === 0) openForm("import", -1, entries);
  } catch {
    $("hint").textContent = "పేర్లు ఉన్న Dec31-Chanda.html కాపీని ఎంచుకోండి.";
  }
};

async function initAdmin() {
  $("adminLink").hidden = true;
  $("manage").hidden = false;
  $("viewer").hidden = false;
  const login = $("login"), logout = $("logout"), note = $("identity");
  try {
    const [{ auth, googleProvider }, fb] = await Promise.all([
      import("../lib/firebase"), import("firebase/auth"),
    ]);
    if (!auth || !googleProvider) throw Error("admin_setup");
    login.onclick = async () => {
      try { await fb.signInWithPopup(auth, googleProvider); }
      catch { note.textContent = "Google లాగిన్ పూర్తి కాలేదు. పాప్‌అప్‌కు అనుమతి ఇచ్చి మళ్లీ ప్రయత్నించండి."; }
    };
    logout.onclick = async () => {
      try { await fb.signOut(auth); }
      catch { note.textContent = "లాగౌట్ కాలేదు. మళ్లీ ప్రయత్నించండి."; }
    };
    fb.onAuthStateChanged(auth, async user => {
      const ticket = ++generation;
      owner = null;
      if (editor.open) editor.close();
      login.hidden = !!user;
      logout.hidden = !user;
      if (state) draw();
      if (!user) {
        note.textContent = "పేర్లు మార్చడానికి అడ్మిన్ ఖాతాతో లాగిన్ అవ్వండి.";
        await refresh();
        return;
      }
      note.textContent = "అనుమతి తనిఖీ చేస్తున్నాం…";
      try {
        const value = await api({action:"check"}, user);
        if (ticket !== generation) return;
        owner = user;
        note.textContent = "ఈ జాబితాను మీరు సవరించవచ్చు.";
        accept(value);
        draw();
        if (incoming) {
          if (state.names.length === 0 && !editor.open) openForm("import", -1, incoming);
          else note.textContent = "జాబితాలో ఇప్పటికే పేర్లు ఉన్నాయి. కొత్త కాపీని లోడ్ చేయలేదు.";
          incoming = null;
        }
      } catch (error) {
        if (ticket !== generation) return;
        note.textContent = explain(error);
        await refresh();
      }
    });
  } catch {
    $("identity").textContent = "Google లాగిన్ అందుబాటులో లేదు. పేజీ మళ్లీ తెరవండి.";
    await refresh();
  }
}

document.querySelectorAll(".close").forEach(b => { b.onclick = () => b.closest("dialog").close(); });
$("refresh").onclick = $("retry").onclick = refresh;
filter.oninput = () => {
  currentPage = 1;
  if (state) draw();
};
$("previous").onclick = () => goToPage(currentPage - 1);
$("next").onclick = () => goToPage(currentPage + 1);

// Allow a single horizontal swipe without intercepting vertical scroll or pinch zoom.
let swipe = null;
$("list").addEventListener("touchstart", event => {
  swipe = event.touches.length === 1 && pageCount > 1 ? event.touches[0] : null;
}, { passive: true });
$("list").addEventListener("touchcancel", () => { swipe = null; });
$("list").addEventListener("touchend", event => {
  const start = swipe;
  swipe = null;
  if (!start || event.touches.length || !window.getSelection()?.isCollapsed) return;
  const end = event.changedTouches[0];
  const dx = end.clientX - start.clientX;
  const dy = end.clientY - start.clientY;
  if (Math.abs(dx) >= 60 && Math.abs(dx) > 2 * Math.abs(dy)) {
    goToPage(currentPage + (dx < 0 ? 1 : -1));
  }
}, { passive: true });
$("zoom").onclick = () => {
  big = !big;
  $("zoom").textContent = big ? "A−" : "A+";
  $("zoom").setAttribute("aria-pressed", String(big));
  if (state) draw();
};
wide.onchange = () => { if (state) draw(); };
window.addEventListener("beforeprint", () => draw(true));
window.addEventListener("afterprint", () => draw());
document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
setInterval(() => { if (!document.hidden) refresh(); }, 30000);
window.addEventListener("hashchange", () => { if (state) draw(); else showView(); });
showView();
setupSharing(() => state);
if (adminPage) initAdmin(); else refresh();
