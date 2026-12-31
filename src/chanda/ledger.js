// This release is read-only. Both the API and the page enforce the same setting.
export const editingEnabled = false;
export const amount = 500;
export const rupees = value => (value < 0 ? "−₹" : "₹") + Math.abs(value).toLocaleString("en-IN");
export const money = count => rupees(count * amount);

export function totals(names, expenses) {
  const collected = names.length * amount;
  const spent = expenses.reduce((sum, row) => sum + row.amount, 0);
  return { collected, spent, balance: collected - spent };
}
export const normalize = value => value.normalize().toLowerCase().replace(/[.\s]/gu, "");

// Build search keys locally. The original Telugu spelling stays on the page.
const initials = {
  "ఎ":"a", "ఏ":"a", "బి":"b", "బీ":"b", "సి":"c", "సీ":"c", "డి":"d", "డీ":"d",
  "ఇ":"e", "ఈ":"e", "ఎఫ్":"f", "జి":"g", "హెచ్":"h", "ఐ":"i", "జె":"j", "జే":"j",
  "కె":"k", "కే":"k", "ఎల్":"l", "ఎం":"m", "ఎమ్":"m", "ఎన్":"n", "ఓ":"o",
  "పి":"p", "పీ":"p", "క్యూ":"q", "ఆర్":"r", "ఎస్":"s", "యస్":"s", "టి":"t",
  "టీ":"t", "యు":"u", "యూ":"u", "వి":"v", "వీ":"v", "డబ్ల్యూ":"w", "ఎక్స్":"x",
  "వై":"y", "జెడ్":"z",
};
const consonants = {
  క:"k", ఖ:"kh", గ:"g", ఘ:"gh", ఙ:"ng", చ:"ch", ఛ:"ch", జ:"j", ఝ:"jh", ఞ:"ny",
  ట:"t", ఠ:"th", డ:"d", ఢ:"dh", ణ:"n", త:"t", థ:"th", ద:"d", ధ:"dh", న:"n",
  ప:"p", ఫ:"ph", బ:"b", భ:"bh", మ:"m", య:"y", ర:"r", ఱ:"r", ల:"l", ళ:"l",
  వ:"v", శ:"sh", ష:"sh", స:"s", హ:"h",
};
const vowels = {
  అ:"a", ఆ:"aa", ఇ:"i", ఈ:"ee", ఉ:"u", ఊ:"oo", ఋ:"ru", ఎ:"e", ఏ:"e",
  ఐ:"ai", ఒ:"o", ఓ:"o", ఔ:"au", "ః":"h", "ఁ":"n",
};
const signs = {
  "ా":"aa", "ి":"i", "ీ":"ee", "ు":"u", "ూ":"oo", "ృ":"ru", "ె":"e",
  "ే":"e", "ై":"ai", "ొ":"o", "ో":"o", "ౌ":"au", "్":"",
};

function romanize(word) {
  let result = "";
  for (let i = 0; i < word.length; i++) {
    const letter = word[i], next = word[i + 1];
    if (consonants[letter]) {
      // An unmarked consonant carries 'a'. A virama suppresses it.
      const sign = signs[next];
      result += consonants[letter] + (sign ?? "a");
      if (sign !== undefined) i++;
    } else if (letter === "ం") {
      result += next && !/[పఫబభమ]/u.test(next) ? "n" : "m";
    } else {
      result += vowels[letter] ?? letter;
    }
  }
  return result;
}

// Accept common alternative spellings without changing Telugu substring search
// or the stricter comparison used when checking for duplicate entries.
function searchKeys(text) {
  const words = text.normalize().toLowerCase().replace(/[\u200c\u200d]/gu, "").split(/[.\s-]+/u).filter(Boolean);
  // Only treat consecutive words before the given name as initials.
  let prefix = 0;
  while (prefix < words.length - 1 && Object.hasOwn(initials, words[prefix])) prefix++;
  const latin = words.map((word, i) => i < prefix ? initials[word] : romanize(word));
  const folded = latin.map(word => word
    .replace(/aa/g, "a").replace(/ee|ii/g, "i").replace(/oo|uu/g, "u")
    .replace(/w/g, "v").replace(/x/g, "ks").replace(/ph/g, "f")
    .replace(/([kstdbg])h/g, "$1").replace(/hm/g, "m")
    .replace(/gum$/, "gam")
    .replace(/ore(?=$|[bcdfghjklmnpqrstvwxyz])/g, "or")
    .replace(/a(?:yya|ia|iya)h?$/, "aia")
    .replace(/ayi/g, "ai").replace(/ao/g, "avu").replace(/([a-z])y$/g, "$1i"));
  return { latin: latin.join(""), folded: folded.join("") };
}

export function matches(names, query) {
  const key = normalize(query);
  const english = /[a-z]/.test(key) ? searchKeys(query) : null;
  return names.map((name, index) => ({ name, index })).filter(({ name, index }) => {
    if (!key || String(index + 1) === key || normalize(name).includes(key)) return true;
    if (!english) return false;
    const keys = searchKeys(name);
    return keys.latin.includes(english.latin) || keys.folded.includes(english.folded);
  });
}

// Paginate after matching to keep the original serial numbers in search results.
export function pageOf(results, requested) {
  const size = 20;
  const count = Math.max(1, Math.ceil(results.length / size));
  const page = Math.min(count, Math.max(1, requested));
  const start = (page - 1) * size;
  return { page, count, start, rows: results.slice(start, start + size) };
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

export const eventTitle = "Golden City Welcomes 2027";

export function asText(names, expenses = []) {
  const { collected, spent, balance } = totals(names, expenses);
  const lines = [eventTitle, "31 డిసెంబర్ 2026", "",
    ...names.map((name, index) => (index + 1) + ". " + name + " — " + money(1)),
    "", "మొత్తం చందా — " + rupees(collected)];
  if (expenses.length) {
    lines.push("", "ఖర్చులు",
      ...expenses.map(({label, amount}, index) => (index + 1) + ". " + label + " — " + rupees(amount)),
      "", "మొత్తం ఖర్చులు — " + rupees(spent), "మిగులు — " + rupees(balance));
  }
  return lines.join("\n");
}
