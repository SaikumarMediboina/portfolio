// This release is read-only. Both the API and the page enforce the same setting.
export const editingEnabled = false;
export const amount = 500;
export const money = count => "₹" + (count * amount).toLocaleString("en-IN");
export const normalize = value => value.normalize().toLowerCase().replace(/[.\s]/gu, "");

export function matches(names, query) {
  const key = normalize(query);
  return names.map((name, index) => ({ name, index }))
    .filter(({ name, index }) => !key || String(index + 1) === key || normalize(name).includes(key));
}

// Read a previous offline copy as text. Never run its HTML or scripts, and never
// upload the source file, payment metadata or the English search aliases.
export function readBackup(text) {
  const match = text.match(/<script\b[^>]*\bid=["']data["'][^>]*>([\s\S]*?)<\/script\s*>/i);
  return readEntries(match && JSON.parse(match[1]));
}

export function readEntries(rows) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 1000) throw Error("invalid_list");
  return rows.map(row => {
    if (!Array.isArray(row) || typeof row[0] !== "string") throw Error("invalid_list");
    const name = row[0].normalize().trim().replace(/\s+/gu, " ");
    if (!/\p{L}/u.test(name) || name.length > 90 || !/^[\p{L}\p{M}\u200c\u200d .'’()\-]+$/u.test(name)) {
      throw Error("invalid_name");
    }
    return name;
  });
}

export function asText(names) {
  return ["31 డిసెంబర్ 2026 • చందా జాబితా", "",
    ...names.map((name, index) => (index + 1) + ". " + name + " — " + money(1)),
    "", "మొత్తం చందా — " + money(names.length)].join("\n");
}
