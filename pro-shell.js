// 共用頂列：logo＋頁名＋「其他計算器」選單（12/21 師傅：組合屋跟鐵皮頁面要一樣有質感）
// 用法：<script src="pro-shell.js" data-logo="組" data-title="組合屋材料表"></script> 放在 <body> 一開頭
(function () {
  const me = document.currentScript;
  const logo = (me && me.dataset.logo) || '算';
  const title = (me && me.dataset.title) || document.title;
  const here = location.pathname.split('/').pop() || 'index.html';
  const LINKS = [
    ['roof-studio.html', '屋頂設計台（鐵皮）'],
    ['combo-material-ref.html', '組合屋材料表'],
    ['index.html', '庫板排版與定錨'],
    ['panel-calc.html', '庫板裁切計算機'],
    ['sheet-mix.html', '佳能板型混搭（含樓梯口）'],
    ['steel-4x6-order.html', '4x6 鋼構屋叫料單'],
    ['stair-calc.html', '鐵樓梯計算器'],
  ];
  const css = `
  body{margin:0}
  .ps-bar{position:sticky;top:0;z-index:50;display:flex;align-items:center;gap:10px;height:52px;padding:0 14px;
    background:rgba(255,255,255,.92);backdrop-filter:saturate(1.4) blur(10px);-webkit-backdrop-filter:saturate(1.4) blur(10px);
    border-bottom:1px solid #e6e8ec;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Noto Sans TC","PingFang TC",sans-serif}
  .ps-bar h1{margin:0;font-size:15px;font-weight:800;color:#1d2329;display:flex;align-items:center;gap:8px;white-space:nowrap;letter-spacing:.5px}
  .ps-logo{display:grid;place-items:center;width:28px;height:28px;border-radius:8px;background:linear-gradient(135deg,#ff8a3d,#e2571c);
    color:#fff;font-size:14px;font-weight:900;box-shadow:0 2px 6px rgba(226,87,28,.35)}
  .ps-bar .ps-menu{position:relative;margin:0 0 0 auto;padding:0;border:0;background:none;box-shadow:none;border-radius:0}
  .ps-menu summary{list-style:none;cursor:pointer;font-size:13px;font-weight:700;padding:7px 12px;border-radius:9px;border:1px solid #e3e5e9;background:#fff;color:#1d2329;white-space:nowrap}
  .ps-menu summary::-webkit-details-marker{display:none}
  .ps-menu[open] summary{background:#fff3ea;border-color:#f5c8a8;color:#e2571c}
  .ps-menu .ps-list{position:absolute;right:0;top:calc(100% + 6px);min-width:220px;background:#fff;border:1px solid #e6e8ec;border-radius:14px;padding:6px;
    box-shadow:0 14px 34px rgba(20,30,50,.16)}
  .ps-menu a{display:block;padding:10px 12px;border-radius:9px;color:#1d2329;text-decoration:none;font-size:14px}
  .ps-menu a:hover{background:#fff6ef;color:#e2571c}
  .ps-menu a.on{background:#fff3ea;color:#e2571c;font-weight:800}`;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  const bar = document.createElement('div'); bar.className = 'ps-bar';
  bar.innerHTML = `<h1><span class="ps-logo">${logo}</span>${title}</h1>
    <details class="ps-menu"><summary>其他計算器 ▾</summary><div class="ps-list">${
      LINKS.map(([h, n]) => `<a href="${h}"${h === here ? ' class="on"' : ''}>${n}</a>`).join('')}</div></details>`;
  const put = () => { document.body.insertBefore(bar, document.body.firstChild);
    const cs = getComputedStyle(document.body), t = parseFloat(cs.paddingTop) || 0, l = parseFloat(cs.paddingLeft) || 0, r = parseFloat(cs.paddingRight) || 0;
    bar.style.margin = `${-t}px ${-r}px ${t ? Math.max(t, 14) : 0}px ${-l}px`; };   // 頁面 body 有留白時，頂列一樣貼齊螢幕邊
  if (document.body) put(); else document.addEventListener('DOMContentLoaded', put);
  document.addEventListener('click', (e) => { const m = bar.querySelector('.ps-menu'); if (m.open && !m.contains(e.target)) m.open = false; });
})();
