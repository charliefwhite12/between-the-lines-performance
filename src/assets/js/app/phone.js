// Puts the dashes in a US phone number, also while it is still being typed: 2015550134 becomes 201-555-0134.
// Numbers from other countries, extensions and anything too long stay as they were written.
export function dashed(value) {
  const text = String(value ?? "").trim(), all = text.replace(/\D/g, "");
  if (/[^\d\s().+-]/.test(text) || (text.startsWith("+") && !text.startsWith("+1"))) return text;
  const one = all.startsWith("1"), n = one ? all.slice(1) : all; // no US area code starts with 1, so that is the country code
  if (n.length > 10) return text;
  return [one ? "1" : "", n.slice(0, 3), n.slice(3, 6), n.slice(6)].filter(Boolean).join("-");
}
// Keeps the cursor behind the same digit while the dashes appear, so fixing one in the middle still works.
export function dashWhileTyping(input) {
  input.addEventListener("input", () => {
    const next = dashed(input.value);
    if (next === input.value) return;
    let left = input.value.slice(0, input.selectionStart ?? input.value.length).replace(/\D/g, "").length, at = 0;
    while (left && at < next.length) if (/\d/.test(next[at++])) left--;
    input.value = next;
    input.setSelectionRange(at, at);
  });
  return input;
}
