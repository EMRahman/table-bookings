/** '07700 900123' and '+44 7700 900123' both become '+447700900123'. Null if not a phone number. */
export function normalisePhone(input: string, countryCode = "44"): string | null {
  let digits = input.replace(/[\s().\-]/g, "").replace(/^\+(\d+?)0(?=7\d{9}$)/, "+$1");
  if (digits.startsWith("00")) digits = `+${digits.slice(2)}`;
  else if (digits.startsWith("0")) digits = `+${countryCode}${digits.slice(1)}`;
  if (!/^\+[1-9]\d{7,14}$/.test(digits)) return null;
  if (digits.startsWith("+44") && !/^\+44\d{9,10}$/.test(digits)) return null;
  return digits;
}
