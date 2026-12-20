// html -> pdf with the pre-installed Chromium.  usage: node build-pdf.cjs explainer.html out.pdf
const { chromium } = require("playwright");
const path = require("path");
(async () => {
  const [, , inp, out] = process.argv;
  const b = await chromium.launch(); const p = await b.newPage();
  await p.goto("file://" + path.resolve(inp));
  await p.pdf({ path: out, format: "A4", printBackground: true, displayHeaderFooter: true,
    headerTemplate: "<span></span>",
    footerTemplate: '<div style="font-size:8px;color:#777;width:100%;text-align:center;font-family:sans-serif">Tally: is the maths right? &middot; page <span class="pageNumber"></span> of <span class="totalPages"></span></div>',
    margin: { top: "18mm", bottom: "20mm", left: "16mm", right: "16mm" } });
  await b.close();
})();
