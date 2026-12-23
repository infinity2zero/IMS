import { encode } from "uqr";

export function upiPayLink(upiId: string, payee: string, paise: number, note: string) {
  const amount = ((paise || 0) / 100).toFixed(2);
  return `upi://pay?pa=${upiId.trim()}&pn=${encodeURIComponent(payee.trim())}&am=${amount}&cu=INR&tn=${encodeURIComponent(note)}`;
}

export function qrModules(text: string) {
  const qr = encode(text, { ecc: "M", border: 2 });
  const cells: { x: number; y: number }[] = [];
  for (let y = 0; y < qr.size; y++) {
    for (let x = 0; x < qr.size; x++) {
      if (qr.data[y]?.[x]) cells.push({ x, y });
    }
  }
  return { size: qr.size, cells };
}
