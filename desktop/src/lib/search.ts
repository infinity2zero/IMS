import { selectAll } from "./db";

export type ResultKind = "Challan" | "Invoice" | "Party" | "Item";
export interface SearchResult {
  kind: ResultKind;
  id: number;
  title: string;
  detail: string;
}

export function resultHref(result: SearchResult) {
  switch (result.kind) {
    case "Challan": return `/challan?edit=${result.id}`;
    case "Invoice": return `/bills/${result.id}`;
    case "Party": return `/parties?record=${result.id}`;
    case "Item": return `/items?record=${result.id}`;
  }
}

const searchQuery = `
  WITH records(kind,id,title,detail,terms,number,sort) AS (
    SELECT 'Challan', c.id, c.direction || ' ' || c.challan_no,
      concat_ws(' · ', p.name, nullif(c.gate_pass_no,''), c.doc_type),
      concat_ws(' ', c.direction, c.challan_no, c.gate_pass_no, c.doc_type, c.po_no, c.wo_no, p.name,
        (SELECT group_concat(l.description || ' ' || coalesce(l.ident_no,''), ' ') FROM challan_lines l WHERE l.challan_id=c.id)),
      c.challan_no, c.date
    FROM challans c JOIN parties p ON p.id=c.party_id
    UNION ALL
    SELECT 'Invoice', i.id, 'Invoice ' || i.invoice_no,
      concat_ws(' · ', p.name, i.date, i.payment_status),
      concat_ws(' ', 'invoice bill', i.invoice_no, p.name, p.gst_no, i.payment_status,
        (SELECT group_concat(concat_ws(' ',l.description,l.gate_pass_no,l.challan_no), ' ') FROM invoice_lines l WHERE l.invoice_id=i.id)),
      i.invoice_no, i.date
    FROM invoices i LEFT JOIN parties p ON p.id=i.party_id
    UNION ALL
    SELECT 'Party', id, name, concat_ws(' · ', nullif(gst_no,''), nullif(branch_division,'')),
      concat_ws(' ',name,gst_no,phone,email,address,branch_division), gst_no, '' FROM parties
    UNION ALL
    SELECT 'Item', id, name, concat_ws(' · ', nullif(hsn_sac,''), nullif(grade,'')),
      concat_ws(' ',name,hsn_sac,grade,category), hsn_sac, '' FROM item_catalog
  ),
  matches AS (
    SELECT kind,id,title,detail, row_number() OVER (PARTITION BY kind ORDER BY
      CASE WHEN lower(number)=$1 OR lower(title)=$1 THEN 0
           WHEN instr(lower(title),$1)=1 THEN 1 ELSE 2 END,
      sort DESC, title COLLATE NOCASE) AS rank
    FROM records
    WHERE NOT EXISTS (SELECT 1 FROM json_each($2) WHERE instr(lower(title || ' ' || terms), value)=0)
  )
  SELECT kind,id,title,detail FROM matches WHERE rank <= 6
  ORDER BY CASE kind WHEN 'Challan' THEN 1 WHEN 'Invoice' THEN 2 WHEN 'Party' THEN 3 ELSE 4 END, rank
`;

export function searchDesk(query: string): Promise<SearchResult[]> {
  const term = query.trim().toLowerCase();
  return term ? selectAll<SearchResult>(searchQuery, [term, JSON.stringify(term.split(/\s+/))]) : Promise.resolve([]);
}
