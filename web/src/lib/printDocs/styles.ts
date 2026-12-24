// Print styles for the Booking cum Invoice, the box label and the receipt (copied from the approved mockups).
// Sizes are in mm/pt so the printed page matches the paper: A4 (invoice), 100 x 150 mm (label), 80 mm roll (receipt).
export const INVOICE_CSS = `/* ================= the printed form: one ruled frame, fixed rows ================= */
.inv{--ink:#111827;--head:#3B1F5E;--num:#EE7E05;--mut:#5B6170;--armut:#6E6878;--rule:#111827;--hair:#C9C6D0;
  --destBg:#EE7E05;--destFg:#fff;--totBg:#3B1F5E;--totFg:#fff;--hotFg:#C2610C;--hotBg:#fff;--fw:.35mm;
  position:absolute;left:0;top:0;width:210mm;height:240mm;padding:7mm 9mm .35mm;
  display:grid;grid-template-rows:20mm 25mm 42mm 74mm 15mm 1fr 3mm;
  font-family:"Plus Jakarta Sans","Jakarta Local","Segoe UI",sans-serif;font-size:8.2pt;color:var(--ink);-webkit-print-color-adjust:exact;print-color-adjust:exact}
.inv{--stubBg:#3B1F5E;--stubFg:#fff}
.inv.bw{--stubBg:#fff;--stubFg:#000;--ink:#000;--head:#000;--num:#000;--mut:#333;--armut:#333;--rule:#000;--hair:#9A9A9A;
  --destBg:#fff;--destFg:#000;--totBg:#fff;--totFg:#000;--hotFg:#000;--hotBg:#fff}
.inv > *{min-height:0;overflow:hidden}
.inv .ar{font-family:"Cairo","Segoe UI",Tahoma,sans-serif;direction:rtl;font-weight:600}
.inv .num{font-family:"JetBrains Mono",Consolas,monospace}
.inv table{width:100%;border-collapse:collapse}
.inv .r{text-align:right}.inv .c{text-align:center}
.inv .k{display:flex;justify-content:space-between;align-items:baseline;gap:2mm;font-size:5.9pt;font-weight:700;color:var(--mut);text-transform:uppercase;letter-spacing:.08em;line-height:1.25}
.inv .k .ar{text-transform:none;letter-spacing:0;font-size:6.9pt;color:var(--armut)}

/* header (outside the frame) */
.inv .hd{display:grid;grid-template-columns:auto 1fr auto;gap:6mm;align-items:center;padding-bottom:3mm}
.inv .logo{height:15.5mm;display:block}
.inv.bw .logo{filter:grayscale(1) contrast(1.25)}
.inv .br{font-size:6.9pt;color:var(--mut);line-height:1.5}
.inv .br b{color:var(--ink);font-size:7.6pt}
.inv .ttl{text-align:right;line-height:1.15}
.inv .ttl .copy{font-size:6.4pt;font-weight:800;letter-spacing:.22em;color:var(--num)}
.inv .ttl .copy .ar{letter-spacing:0;font-size:7pt;margin-right:2mm}
.inv .ttl .en{font-size:14pt;font-weight:800;color:var(--head);letter-spacing:.01em;white-space:nowrap;margin-top:.6mm}
.inv .ttl .arb{font-size:11pt;font-weight:700;margin-right:2.5mm}
.inv .ttl .no{font-size:7.1pt;color:var(--mut);margin-top:.8mm}
.inv .ttl .no b{color:var(--ink)}

/* the frame: rows 2-5 share one outer border; cells are split by rules */
.inv .fr{border:var(--fw) solid var(--rule);border-bottom:0;display:grid}
.inv .fr.last{border-bottom:var(--fw) solid var(--rule)}
.inv .fr > div{border-left:var(--fw) solid var(--rule);min-width:0;overflow:hidden}
.inv .fr > div:first-child{border-left:0}
.inv .sh{display:flex;justify-content:space-between;align-items:baseline;padding:1.3mm 2.6mm 1mm;border-bottom:.2mm solid var(--rule);font-size:6.6pt;font-weight:800;letter-spacing:.1em;color:var(--head)}
.inv .sh b{color:var(--num);margin-right:1.6mm;font-family:"JetBrains Mono",Consolas,monospace;letter-spacing:0}
.inv .sh .ar{font-size:7.8pt;letter-spacing:0;font-weight:700}
.inv .sh small{font-weight:600;letter-spacing:0;color:var(--mut);font-size:6.4pt;margin-left:1.4mm}

/* row 2: booking id | barcode | destination */
.inv .idr{grid-template-columns:74mm 1fr 62mm}
.inv .idc{padding:2.2mm 3mm}
.inv .bid{font-size:27pt;font-weight:800;letter-spacing:.015em;line-height:1;margin-top:1.1mm;font-variant-numeric:tabular-nums;color:var(--ink)}
.inv .from{font-size:7pt;color:var(--mut);margin-top:1.4mm}.inv .from b{color:var(--ink)}
.inv .bcc{padding:2.6mm 4mm;display:flex;flex-direction:column;justify-content:center}
.inv .bcc svg{display:block;width:100%;height:13mm}
.inv .bcc .t{font-size:6.4pt;letter-spacing:.3em;text-align:center;margin-top:.6mm;color:var(--mut);font-family:"JetBrains Mono",Consolas,monospace}
.inv .dest{background:var(--destBg);color:var(--destFg);padding:1.4mm 3.4mm;display:flex;flex-direction:column;justify-content:center}
.inv .dest .k,.inv .dest .k .ar{color:var(--destFg)}
.inv .dest .cty{display:flex;justify-content:space-between;align-items:baseline;gap:2mm;margin-top:.6mm}
.inv .dest .cty .en{font-size:19pt;font-weight:800;letter-spacing:.05em;line-height:1}
.inv .dest .cty .ar{font-size:14pt;font-weight:800;line-height:1}
.inv .dest .city{font-size:7.6pt;font-weight:700;margin-top:1mm}

/* --- direction A: baggage tag (big 3-letter destination code) --- */
.inv .idr.bt{grid-template-columns:77mm 1fr 62mm}
.inv .rt{display:flex;align-items:center;gap:2mm;font-family:"JetBrains Mono",Consolas,monospace;font-weight:800;font-size:8.5pt;margin-bottom:1.4mm}
.inv .rt i{flex:1;border-top:.3mm dashed var(--ink);position:relative}
.inv .rt i:first-of-type:after{display:none}
.inv .rt i:after{content:"";position:absolute;right:-.3mm;top:-1.25mm;border:1.1mm solid transparent;border-left:1.6mm solid var(--ink);border-right:0}
.inv .dest .code{font-size:26pt;font-weight:800;letter-spacing:.05em;line-height:.9;margin-top:.3mm}
.inv .dest .full{font-weight:800;margin-top:.4mm;white-space:nowrap;letter-spacing:.02em;line-height:1.1}
.inv .dest .sub2{display:flex;justify-content:space-between;align-items:baseline;gap:2mm;font-size:7pt;font-weight:700;margin-top:.2mm;white-space:nowrap;line-height:1.2}
.inv .dest .sub2 .ar{font-size:8.6pt;font-weight:700}
/* --- direction B: filing stub down the left edge --- */
.inv.stub{padding-left:24mm}
.inv .stb{position:absolute;left:0;top:0;width:18mm;height:240mm;background:var(--stubBg);color:var(--stubFg);border-right:.35mm dashed var(--rule);overflow:hidden}
.inv .stb .in{position:absolute;inset:7mm 0 6mm;writing-mode:vertical-rl;transform:rotate(180deg);display:flex;align-items:center;justify-content:space-between}
.inv .stb .sid{font-size:30pt;font-weight:800;letter-spacing:.04em;line-height:1}
.inv .stb .sl{font-size:6pt;font-weight:800;letter-spacing:.2em;opacity:.85}
.inv .stb .sc{font-size:20pt;font-weight:800;letter-spacing:.06em;font-family:"JetBrains Mono",Consolas,monospace}
.inv .stb .cp{font-size:6.2pt;font-weight:800;letter-spacing:.22em}
.inv .stb .grp{display:flex;align-items:center;gap:2.4mm}
.inv .idr.st{grid-template-columns:1fr 76mm}
.inv .idr.st .bcc{display:grid;grid-template-columns:auto 1fr;gap:4mm;align-items:center}
.inv .idr.st .bid{font-size:18pt}
.inv .dest .big{font-weight:800;letter-spacing:.04em;line-height:1;margin-top:1mm;white-space:nowrap}
.inv.stub .pr{grid-template-columns:62mm 1fr}
.inv.stub .fl .ph{font-size:7.5pt}
.inv.stub .bottom{gap:5mm}
.inv.stub .hd{gap:4mm}.inv.stub .logo{height:13.5mm}.inv.stub .br{font-size:6.5pt}.inv.stub .ttl .en{font-size:12.5pt}

/* mode of cargo stacked over the booking ID */
.inv .idc .mrow{display:flex;align-items:baseline;gap:2mm}
.inv .idc .mv{font-size:16pt;font-weight:800;letter-spacing:.03em;line-height:1}
.inv .idc .ma{font-family:"Cairo","Segoe UI",sans-serif;font-size:8pt;font-weight:700;color:var(--mut)}
.inv .idc .k2{margin-left:auto;align-self:flex-start}
.inv .idc .bid{margin-top:.2mm}
.inv .idr.st .idc .mv{font-size:11pt}
.inv .rt b{font-size:6.6pt;letter-spacing:.14em;padding:0 1.4mm;background:#fff;color:var(--ink)}
.inv.stub .stb .md{font-size:13pt;font-weight:800;letter-spacing:.12em}
.inv .idr.st .bcc{display:grid;grid-template-columns:auto 1fr !important;gap:4mm}
.inv .idr.st .idc{padding:0}
/* long names: shrink, then wrap to two lines, never cut */
.inv .fl .nm,.inv .fl .addr{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;line-height:1.15}
/* note box */
.inv .nbox{grid-column:1/4;border:.3mm solid var(--ink);height:13mm;padding:1.1mm 2.6mm;align-self:start}
.inv .bottom.off .nbox{grid-column:1/-1}
.inv .nbox .tx{font-size:8pt;font-weight:600;margin-top:.6mm;line-height:1.3}
.inv .nbox .lines{margin-top:3.6mm;border-bottom:.15mm solid var(--hair)}

/* row 3: parties */
.inv .pr{grid-template-columns:72mm 1fr}
.inv .fl{display:grid}
.inv .fl > div{padding:.7mm 2.6mm;border-top:.15mm solid var(--hair);border-left:.15mm solid var(--hair)}
.inv .fl .v{font-size:8.1pt;font-weight:600;margin-top:.2mm;line-height:1.3}
.inv .fl .ph{font-family:"JetBrains Mono",Consolas,monospace;font-weight:800;font-size:8pt;white-space:nowrap}
.inv .fl .nm{font-size:10.5pt;font-weight:800}
.inv .fl .addr{font-weight:500}
.inv .fl .none{color:var(--mut);font-weight:500;font-style:italic}
.inv .fl .hi{font-weight:800}
.inv .shp .fl{grid-template-columns:1fr 1fr}
.inv .rcv .fl{grid-template-columns:1fr 1fr 1.15fr 1.15fr}
.inv .fl .s2{grid-column:span 2}.inv .fl .sa{grid-column:1/-1}
.inv .fl .nl{border-left:0}
.inv .fl .nt{border-top:0}

/* row 4: boxes | charges, fixed height */
.inv .mr{grid-template-columns:1fr 1fr}
.inv .mr > div{display:flex;flex-direction:column}
.inv .tbl th{font-size:5.8pt;font-weight:800;color:var(--mut);text-transform:uppercase;letter-spacing:.06em;padding:.9mm 2.4mm .7mm;text-align:left;border-bottom:.2mm solid var(--rule);line-height:1.25}
.inv .tbl th .ar{display:block;text-transform:none;letter-spacing:0;font-size:6.5pt;font-weight:600;color:var(--armut);direction:ltr}
.inv .tbl th.r,.inv .tbl th.r .ar{text-align:right}.inv .tbl th.c,.inv .tbl th.c .ar{text-align:center}
.inv .tbl td{padding:.72mm 2.4mm;border-bottom:.15mm solid var(--hair);line-height:1.3}
.inv .tbl td.num{font-size:7.4pt}
.inv .bhead,.inv .bgrid{display:grid;grid-template-columns:repeat(3,1fr)}
.inv .bhead{font-size:5.6pt;font-weight:800;color:var(--mut);text-transform:uppercase;letter-spacing:.05em;border-bottom:.2mm solid var(--rule)}
.inv .bhead div,.inv .bgrid div{display:grid;grid-template-columns:5.5mm 1fr auto;gap:1mm;padding:.68mm 2.2mm;white-space:nowrap;align-items:baseline}
.inv .bgrid div{border-bottom:.15mm solid var(--hair);border-right:.15mm solid var(--hair);font-family:"JetBrains Mono",Consolas,monospace;font-size:6.7pt}
.inv .bgrid div:nth-child(3n){border-right:0}
.inv .bgrid b{font-weight:800}
.inv .bgrid em{font-style:normal;color:var(--mut);font-size:6.3pt}
.inv .pfoot{margin-top:auto;display:flex;justify-content:space-between;padding:1.2mm 2.6mm;border-top:.2mm solid var(--rule);font-size:6.8pt;font-weight:700}
.inv .pfoot.note{border-top:.2mm dashed var(--rule)}
.inv .tot{margin-top:auto;border-top:.2mm solid var(--rule)}
.inv .tot td{padding:1.15mm 2.6mm}
.inv .tot .lab{display:flex;justify-content:space-between;gap:2mm}
.inv .tot .lab .ar{color:var(--mut);font-size:7.3pt}
.inv .tot .gt td{background:var(--totBg);color:var(--totFg);font-size:12pt;font-weight:800;padding:2.3mm 2.6mm}
.inv .tot .gt .ar{color:var(--totFg);font-size:9.5pt}

/* row 5: summary */
.inv .sm{grid-template-columns:1.9fr 1fr 1fr 1.15fr 1.2fr}
.inv .sm > div{padding:1.5mm 2.6mm}
.inv .sm .big{font-size:12.5pt;font-weight:800;margin-top:.3mm;line-height:1.1}
.inv .sm .big small{font-size:7pt;font-weight:700;color:var(--mut);margin-left:.6mm}
.inv .sm .goods{font-size:7.8pt;font-weight:600;margin-top:.4mm;line-height:1.3}
.inv .sm .hot{background:var(--hotBg)}
.inv .sm .hot .big,.inv .sm .hot .big small{color:var(--hotFg)}
/* black & white: no solid fills (less ink); the key figures stand out by weight and rules */
.inv.bw .sm .hot .big{font-weight:900;font-size:14pt}
.inv.bw .tot .gt td{border-top:.6mm solid #000;font-weight:900;font-size:13pt}.inv.bw .tot .gt .ar{font-weight:800}
.inv.bw .dest{outline:.8mm solid #000;outline-offset:-.8mm;position:relative;padding-top:5.2mm}
.inv.bw .dest .k{background:#000;position:absolute;left:0;right:0;top:0;padding:.9mm 3.4mm .7mm}.inv.bw .dest .k,.inv.bw .dest .k .ar{color:#fff}
.inv.bw .dest .code,.inv.bw .dest .full,.inv.bw .dest .big,.inv.bw .dest .cty .en,.inv.bw .dest .cty .ar{font-weight:900}

/* bottom: signature lines + QR */
.inv .bottom{display:grid;grid-template-columns:1fr 1fr 1fr 29mm;grid-template-rows:auto 1fr;column-gap:7mm;row-gap:3mm;align-items:end;padding:3mm 0 0}
.inv .bottom.off{grid-template-columns:1fr 1fr 1fr}
.inv .qrb{grid-column:4;grid-row:1/3}
.inv .sg{display:flex;flex-direction:column;justify-content:flex-end;height:100%}
.inv .sg .who{font-size:7.4pt;font-weight:700;margin-bottom:auto}
.inv .sg .ln{border-top:.3mm solid var(--ink);padding-top:1.2mm;display:flex;justify-content:space-between;gap:2mm;font-size:7.2pt;font-weight:800;white-space:nowrap}
.inv .sg .ln .ar{font-size:7.6pt;font-weight:700}
.inv .sg .sub{display:flex;justify-content:space-between;gap:2mm;font-size:6.2pt;color:var(--mut);margin-top:.5mm;white-space:nowrap}
.inv .qrb{display:flex;flex-direction:column;align-items:center;align-self:end}
.inv .qrb svg{display:block;width:24mm;height:24mm}
.inv .qrb .cap{display:flex;gap:1.6mm;font-size:6.3pt;font-weight:800;margin-top:.8mm;white-space:nowrap}
.inv .foot{display:flex;justify-content:space-between;font-size:6.3pt;color:var(--mut);align-items:end;border-top:.15mm solid var(--hair);padding-top:.3mm;line-height:1.2}

/* office copy on plain A4: the declaration is printed by us */
.decl.st{left:24mm}
.decl.st .b p{font-size:6.6pt;line-height:1.45}.decl.st .b p + p{font-size:7.1pt;line-height:1.5}
.inv.stub.full .stb{height:297mm}
.decl{position:absolute;left:9mm;right:9mm;top:243mm;bottom:9mm;border:.35mm solid #000;font-family:"Plus Jakarta Sans","Jakarta Local","Segoe UI",sans-serif;color:#000;display:grid;grid-template-rows:auto 1fr}
.decl .h{display:flex;justify-content:space-between;align-items:baseline;padding:1.4mm 3mm 1mm;border-bottom:.2mm solid #000;font-size:7pt;font-weight:800;letter-spacing:.12em}
.decl .h .ar{font-family:"Cairo","Segoe UI",sans-serif;font-size:9pt;letter-spacing:0;font-weight:700}
.decl .b{display:grid;grid-template-columns:1fr 1fr}
.decl .b p{margin:0;padding:2mm 3mm;font-size:6.9pt;line-height:1.5;text-align:justify}
.decl .b p + p{border-left:.2mm solid #000;direction:rtl;font-family:"Cairo","Segoe UI",sans-serif;font-size:7.4pt;line-height:1.55;font-weight:500}

/* colour PDF: the Declaration as on the pre-printed sheet */
.cdecl{position:absolute;left:0;right:0;top:241mm;bottom:0;font-family:"Plus Jakarta Sans","Jakarta Local","Segoe UI",sans-serif}
.cdecl .band{display:flex;justify-content:space-between;align-items:center;background:linear-gradient(90deg,#E86D58,#EE7E05);color:#fff;font-weight:800;font-size:11pt;padding:1.3mm 9mm;letter-spacing:.06em}
.cdecl .band .ar{font-family:"Cairo","Segoe UI",sans-serif;font-size:12pt;letter-spacing:0}
.cdecl .b{display:grid;grid-template-columns:1fr 1fr;gap:6mm;padding:2mm 9mm 0;color:#3B1F5E}
.cdecl .b p{margin:0;font-size:6.6pt;line-height:1.45;text-align:justify}
.cdecl .b p + p{direction:rtl;font-family:"Cairo","Segoe UI",sans-serif;font-size:7.1pt;line-height:1.5;font-weight:500}
.cdecl .strip{position:absolute;left:0;right:0;bottom:0;background:#3B1F5E;color:#fff;font-weight:700;font-size:8pt;text-align:center;padding:2mm}
/* signed online */
.inv .sg .esig{height:11mm;display:flex;align-items:flex-end;justify-content:space-between;gap:1.5mm;margin-bottom:.4mm}
.inv .sg .esig svg{height:10.5mm;width:30mm;display:block}
.inv .sg .esig .st{font-size:5.6pt;font-weight:800;letter-spacing:.1em;border:.3mm solid var(--num);color:var(--num);padding:.5mm 1mm;transform:rotate(-4deg);white-space:nowrap;margin-bottom:1.5mm}
.inv.bw .sg .esig .st{border-color:#000;color:#000}

/* page 2: box list */
.inv.p2{grid-template-rows:20mm 1fr 15mm 3mm}
.inv .p2h{display:grid;grid-template-columns:auto 1fr 58mm;gap:6mm;align-items:center;padding-bottom:3mm}
.inv .p2h .t{font-size:13pt;font-weight:800;color:var(--head)}.inv .p2h .t .ar{font-size:10.5pt;margin-right:2mm}
.inv .p2h .s{font-size:7pt;color:var(--mut);margin-top:.6mm}
.inv .p2h svg{display:block;width:100%;height:10mm}
.inv .cols3{display:grid;grid-template-columns:repeat(3,1fr);border:var(--fw) solid var(--rule);border-bottom:0;align-items:start}
.inv .cols3 > div{border-left:var(--fw) solid var(--rule)}.inv .cols3 > div:first-child{border-left:0}
.inv .sm.s4{grid-template-columns:1fr 1fr 1fr 1fr}
/* Cairo's tall line box would lift the signature lines; fix their height so every copy matches */
.inv .sg .ln,.inv .sg .sub{line-height:1.25}.inv .sg .ln .ar,.inv .sg .sub .ar{line-height:1.25}
`;

export const LABEL_CSS = `.ar{font-family:"Cairo","Segoe UI",Tahoma,sans-serif;direction:rtl;font-weight:700}
.num{font-family:"JetBrains Mono",Consolas,monospace}
.k{display:flex;justify-content:space-between;align-items:baseline;gap:2mm;font-size:5.8pt;font-weight:800;color:#333;text-transform:uppercase;letter-spacing:.1em;line-height:1.25}
.k .ar{text-transform:none;letter-spacing:0;font-size:7pt;font-weight:600}
/* ============ LABEL 100 x 150 mm, black only (thermal) ============ */
.lab{width:100mm;height:150mm;background:#fff;color:#000;padding:3.5mm;box-shadow:0 18px 36px -18px rgba(17,24,39,.5);position:relative;overflow:hidden}
.lab .fr{border:.5mm solid #000;height:100%;display:grid}
.lab .fr > div{border-top:.35mm solid #000;min-height:0;overflow:hidden}
.lab .fr > div:first-child{border-top:0}
.lab .hd{display:flex;align-items:center;justify-content:space-between;padding:1.6mm 2.4mm}
.lab .hd img{height:8mm;filter:grayscale(1) contrast(1.4)}
.lab .hd .ph{text-align:right;font-size:6.4pt;line-height:1.35}.lab .hd .ph b{font-size:7.4pt}
.lab .dst{background:#000;color:#fff;padding:1.6mm 3mm;display:grid;grid-template-columns:auto 1fr;column-gap:3mm;align-items:center}
.lab .dst .k,.lab .dst .k .ar{color:#fff}
.lab .dst .code{font-size:42pt;font-weight:800;line-height:.9;letter-spacing:.02em}
.lab .dst .nm{font-size:11pt;font-weight:800;letter-spacing:.04em;white-space:nowrap;overflow:hidden}
.lab .dst .sb{display:flex;justify-content:space-between;gap:2mm;font-size:7.6pt;font-weight:700;margin-top:.6mm;white-space:nowrap}
.lab .dst .sb .ar{font-size:9pt}
.lab .idb{display:grid;grid-template-columns:1fr 27mm;align-items:stretch}
.lab .idb > div{padding:1.6mm 2.6mm}
.lab .idb .mrow{display:flex;align-items:baseline;gap:1.6mm}
.lab .idb .mv{font-size:14pt;font-weight:800;letter-spacing:.03em;line-height:1}
.lab .idb .ma{font-size:7.5pt;color:#333}
.lab .idb .bid{font-size:26pt;font-weight:800;line-height:1;letter-spacing:.01em;margin-top:.4mm}
.lab .idb .bx{border-left:.35mm solid #000;text-align:center;display:flex;flex-direction:column;justify-content:center}
.lab .idb .bx .n{font-size:24pt;font-weight:800;line-height:1}
.lab .idb .bx .of{font-size:8pt;font-weight:800;margin-top:.4mm}
.lab.mini{width:50mm;height:25mm;padding:1.3mm 2mm 1mm;display:flex;flex-direction:column;font-family:"Plus Jakarta Sans","Jakarta Local","Segoe UI",sans-serif}
.lab.mini .mh{display:flex;justify-content:space-between;align-items:baseline;font-size:5.4pt;font-weight:800;letter-spacing:.06em;line-height:1.1;white-space:nowrap}
.lab.mini .mh .mt{font-size:7.4pt;font-weight:900;letter-spacing:.03em}.lab.mini .mh i{font-style:normal;font-weight:700}
.lab.mini svg{display:block;width:100%;height:9.2mm;margin-top:.9mm}
.lab.mini .mc{font-size:6.4pt;font-weight:700;letter-spacing:.3em;text-align:center;line-height:1.1;margin-top:.4mm}
.lab.mini .mf{display:flex;justify-content:space-between;align-items:baseline;margin-top:auto;border-top:.3mm solid #000;padding-top:.4mm;line-height:1}
.lab.mini .mb{font-size:7pt;font-weight:700}.lab.mini .mb b{font-size:9pt;font-weight:900}
.lab.mini .mw{font-size:11.5pt;font-weight:900}.lab.mini .mw small{font-size:6pt;font-weight:700;margin-left:.4mm}
/* "Barcode + weight only" (ticked on the print page): only the barcode and the weight in small text */
.lab.mini .mpw{display:none}
.plain .lab.mini{justify-content:center;padding:1.5mm 2.5mm}
.plain .lab.mini .mh,.plain .lab.mini .mf,.plain .lab.mini .mc{display:none}
.plain .lab.mini svg{height:15.5mm;margin-top:0}
.plain .lab.mini .mpw{display:block;text-align:center;font-size:6pt;font-weight:600;line-height:1.1;margin-top:.8mm}
.lab .bcd{padding:1.6mm 4mm 1mm;display:flex;flex-direction:column;justify-content:center}
.lab .bcd svg{display:block;width:100%;height:15mm}
.lab .bcd .t{font-size:7pt;letter-spacing:.35em;text-align:center;margin-top:.6mm;font-weight:700}
.lab .pt{padding:1.6mm 2.6mm}
.lab .pt .who{font-size:13pt;font-weight:800;line-height:1.12;margin-top:.5mm;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
.lab .pt .tel{font-family:"JetBrains Mono",Consolas,monospace;font-size:10pt;font-weight:800;margin-top:.8mm;white-space:nowrap}
.lab .pt .ad{font-size:8pt;font-weight:600;line-height:1.3;margin-top:.8mm;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow:hidden}
.lab .pt .cs{font-size:8.6pt;font-weight:800;margin-top:.6mm}
.lab .fm{display:grid;grid-template-columns:1fr auto;gap:2mm;align-items:end;padding:1.1mm 2.6mm}
.lab .fm > div{min-width:0}
.lab .fm .who{font-size:8.6pt;font-weight:800;margin-top:.3mm;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.lab .fm .tel{font-family:"JetBrains Mono",Consolas,monospace;font-size:8pt;font-weight:800;white-space:nowrap}
.lab .ft{display:grid;grid-template-columns:1fr 1fr 1fr}
.lab .ft > div{padding:1.2mm 2.4mm;border-left:.35mm solid #000}.lab .ft > div:first-child{border-left:0}
.lab .ft .k{white-space:nowrap}.lab .ft .k .ar{font-size:6.4pt}
.lab .ft .v{font-size:10pt;font-weight:800;margin-top:.2mm;white-space:nowrap}
.lab .ft .v small{font-size:6.5pt;margin-left:.5mm}
/* L1 tag */
.lab.t1 .fr{grid-template-rows:11mm 25mm 20mm 21mm 1fr 11.5mm 12mm}
/* L2 stub */
.lab.t2{padding-left:21mm}
.lab.t2 .stb{position:absolute;left:3.5mm;top:3.5mm;bottom:3.5mm;width:16mm;background:#000;color:#fff;overflow:hidden}
.lab.t2 .stb .in{position:absolute;inset:3mm 0;writing-mode:vertical-rl;transform:rotate(180deg);display:flex;align-items:center;justify-content:space-between}
.lab.t2 .stb .sid{font-size:30pt;font-weight:800;letter-spacing:.03em;line-height:1}
.lab.t2 .stb .sm{font-size:12pt;font-weight:800;letter-spacing:.12em}
.lab.t2 .stb .sb{font-size:14pt;font-weight:800;font-family:"JetBrains Mono",Consolas,monospace}
.lab.t2 .fr{border-left:0;grid-template-rows:11mm 25mm 20mm 1fr 12mm 19mm 12mm}
.lab.t2 .dst{grid-template-columns:1fr}
.lab.t2 .dst .big{font-size:19pt;font-weight:800;letter-spacing:.03em;line-height:1;white-space:nowrap;overflow:hidden;margin-top:.5mm}
.lab.t2 .idb{grid-template-columns:1fr 24mm}
`;

export const RECEIPT_CSS = `.ar{font-family:"Cairo","Segoe UI",Tahoma,sans-serif;direction:rtl;font-weight:700}
.num{font-family:"JetBrains Mono",Consolas,monospace}
.k{display:flex;justify-content:space-between;align-items:baseline;gap:2mm;font-size:5.8pt;font-weight:800;color:#333;text-transform:uppercase;letter-spacing:.1em;line-height:1.25}
.k .ar{text-transform:none;letter-spacing:0;font-size:7pt;font-weight:600}
/* ============ RECEIPT 80 mm ============ */
.rc{width:80mm;background:#fff;color:#000;padding:4mm 4mm 5mm;box-shadow:0 18px 36px -18px rgba(17,24,39,.5);font-size:8pt}
.rc .top{text-align:center}
.rc .top img{height:10mm;filter:grayscale(1) contrast(1.4)}
.rc .top .br{font-size:6.8pt;line-height:1.45;margin-top:1mm}.rc .top .br b{font-size:7.6pt}
.rc .ttl{display:flex;justify-content:space-between;align-items:baseline;border-top:.5mm solid #000;border-bottom:.2mm solid #000;margin-top:2mm;padding:1.2mm 0;font-size:8.5pt;font-weight:800;letter-spacing:.12em}
.rc .ttl .ar{font-size:9.5pt;letter-spacing:0}
.rc .idb{padding:2mm 0 1mm}
.rc .mrow{display:flex;align-items:baseline;gap:1.6mm}
.rc .mv{font-size:13pt;font-weight:800;letter-spacing:.03em;line-height:1}
.rc .ma{font-size:7.5pt;color:#333}
.rc .mrow .k{margin-left:auto}
.rc .bid{font-size:25pt;font-weight:800;line-height:1;margin-top:.4mm}
.rc svg.bc{display:block;width:100%;height:11mm;margin-top:1.6mm}
.rc .route{display:flex;align-items:center;gap:2mm;font-family:"JetBrains Mono",Consolas,monospace;font-weight:800;font-size:9pt;margin-top:2mm;padding:1.4mm 2mm;background:#000;color:#fff}
.rc .route i{flex:1;border-top:.3mm dashed #fff}
.rc .route .to{font-family:"Plus Jakarta Sans","Jakarta Local",sans-serif;font-size:7pt;font-weight:700}
.rc .kv{display:grid;grid-template-columns:20mm 1fr;border-bottom:.15mm solid #999;padding:1.2mm 0;gap:2mm}
.rc .kv .v{font-weight:600;line-height:1.3;text-align:right}
.rc .kv .v b{font-weight:800}
.rc .kv .v .tel{font-family:"JetBrains Mono",Consolas,monospace;font-weight:800}
.rc .sec{font-size:6.4pt;font-weight:800;letter-spacing:.14em;margin-top:2.4mm;padding-bottom:.8mm;border-bottom:.3mm solid #000;display:flex;justify-content:space-between}
.rc .sec .ar{font-size:7.4pt;letter-spacing:0}
.rc table{width:100%;border-collapse:collapse}
.rc td,.rc th{padding:.8mm 0;border-bottom:.15mm solid #ccc;font-size:7.6pt}
.rc th{font-size:5.8pt;font-weight:800;letter-spacing:.08em;text-align:left;color:#333}
.rc .r{text-align:right}
.rc .sum{display:grid;grid-template-columns:1fr 1fr 1fr;margin-top:2mm;border:.3mm solid #000}
.rc .sum > div{padding:1.2mm 1.6mm;border-left:.3mm solid #000}.rc .sum > div:first-child{border-left:0}
.rc .sum .v{font-size:11pt;font-weight:800;margin-top:.2mm}.rc .sum .v small{font-size:6pt;margin-left:.4mm}
.rc .sum .hot{background:#000;color:#fff}.rc .sum .hot .k,.rc .sum .hot .k .ar{color:#fff}
.rc .tot td{border:0;padding:.9mm 0}
.rc .tot .gt td{background:#000;color:#fff;font-size:12pt;font-weight:800;padding:1.8mm 1.6mm}
.rc .qr{display:grid;grid-template-columns:24mm 1fr;gap:3mm;align-items:center;margin-top:3mm;padding-top:2.4mm;border-top:.3mm dashed #000}
.rc .qr svg{display:block;width:24mm;height:24mm}
.rc .qr .t{font-size:9pt;font-weight:800;line-height:1.3}.rc .qr .t .ar{display:block;font-size:9pt}
.rc .qr .s{font-size:6.6pt;color:#333;margin-top:1mm;line-height:1.4}
.rc .note{border:.3mm solid #000;padding:1.2mm 1.8mm;margin-top:2.4mm}
.rc .note .v{font-weight:600;margin-top:.4mm;line-height:1.3}
.rc .thx{text-align:center;font-size:7pt;margin-top:3mm;line-height:1.5}
.rc .thx .ar{display:block;font-size:8pt}
`;
