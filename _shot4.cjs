const path = require("path");
const fs = require("fs");
const P = "D:/人工智能智慧记忆";
const puppeteer = require(path.join(P, "node_modules/.pnpm/puppeteer@25.19.0/node_modules/puppeteer"));
const exe = ["C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe"].find(fs.existsSync);

(async () => {
  const b = await puppeteer.launch({ executablePath: exe, headless: true, args: ["--no-sandbox"] });
  const p = await b.newPage();
  const errs = [];
  p.on("pageerror", (e) => errs.push(String(e)));
  await p.setViewport({ width: 1440, height: 900 });
  await p.goto("file:///D:/人工智能智慧记忆/路演口播讲稿_不超时版.html", { waitUntil: "networkidle0" });
  await p.screenshot({ path: path.join(P, "_s1.png") });
  await p.evaluate(() => {
    const h = [...document.querySelectorAll("h2")].find((x) => x.textContent.includes("逐页讲稿"));
    window.scrollTo(0, h.getBoundingClientRect().top + window.scrollY - 40);
  });
  await new Promise((r) => setTimeout(r, 800));
  await p.screenshot({ path: path.join(P, "_s2.png") });
  await p.evaluate(() => { window.scrollTo(0, 0); enterPresenter(); });
  await new Promise((r) => setTimeout(r, 1500));
  await p.screenshot({ path: path.join(P, "_s3.png") });
  console.log("errors:", errs.length ? errs : "none");
  await b.close();
})();
