const fs = require('fs');
const path = require('path');

const LIMIT = 24 * 1024 * 1024;       // 24 MiB 安全线
const CHUNK_SIZE = 12 * 1024 * 1024;  // 每片 12 MiB

function walk(dir) {
  let list = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) list = list.concat(walk(p));
    else list.push(p);
  }
  return list;
}

const distDir = path.join(process.cwd(), 'dist');
for (const file of walk(distDir)) {
  const size = fs.statSync(file).size;
  if (size <= LIMIT) continue;
  if (!file.endsWith('.html')) {
    throw new Error(`超大文件不是 HTML: ${file} (${size})`);
  }

  const html = fs.readFileSync(file, 'utf8');
  const dir = path.dirname(file);
  const base = path.basename(file, '.html');

  const re = /<script([^>]*)>([\s\S]*?)<\/script>/gi;
  let m, best = null;
  while ((m = re.exec(html)) !== null) {
    if (!best || m[2].length > best.code.length) {
      best = { attrs: m[1], code: m[2], full: m[0], index: m.index };
    }
  }

  if (!best || best.code.length < 10 * 1024 * 1024) {
    throw new Error(`找不到足够大的内联 script: ${file}`);
  }

  const idMatch = best.attrs.match(/\bid\s*=\s*["']([^"']+)["']/i);
  const typeMatch = best.attrs.match(/\btype\s*=\s*["']([^"']+)["']/i);
  const scriptId = idMatch ? idMatch[1] : '';
  const scriptType = typeMatch ? typeMatch[1] : '';

  const buf = Buffer.from(best.code, 'utf8');
  const parts = [];
  for (let i = 0; i < buf.length; i += CHUNK_SIZE) {
    parts.push(buf.subarray(i, i + CHUNK_SIZE).toString('base64'));
  }

  const partFiles = parts.map((b64, idx) => {
    const name = `${base}__part${idx}.js`;
    fs.writeFileSync(
      path.join(dir, name),
      `window.__SPLIT_PARTS__=window.__SPLIT_PARTS__||[];window.__SPLIT_PARTS__.push("${b64}");`
    );
    return name;
  });

  const loader =
    partFiles.map(p => `<script src="./${p}"></script>`).join('') +
    `<script>(function(){` +
    `var dec=new TextDecoder('utf-8'),out=[],arr=(window.__SPLIT_PARTS__||[]);` +
    `for(var i=0;i<arr.length;i++){var bin=atob(arr[i]),u=new Uint8Array(bin.length);for(var j=0;j<bin.length;j++)u[j]=bin.charCodeAt(j);out.push(dec.decode(u));}` +
    `var s=document.createElement('script');` +
    (scriptId ? `s.id=${JSON.stringify(scriptId)};` : '') +
    (scriptType ? `s.type=${JSON.stringify(scriptType)};` : '') +
    `s.textContent=out.join('');document.head.appendChild(s);` +
    `})();</script>`;

  const newHtml = html.slice(0, best.index) + loader + html.slice(best.index + best.full.length);
  fs.writeFileSync(file, newHtml);
  console.log(`拆分成功: ${file} -> ${partFiles.length} 个分片`);
}
console.log('大文件检查完成');
