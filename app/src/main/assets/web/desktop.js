/* Silike Android · 桌面自定义层
 * 在 silike 的 Home 渲染之后注入。通过 window.SilikeDesktop (Java Bridge) 读写设置。
 * 不修改 silike 原始文件，纯叠加：监听 DOM 变化，给 #installed 列表加类、排序、隐藏、换壁纸。
 */
(function () {
  'use strict';
  if (window.__silikeDesktop) return;
  window.__silikeDesktop = true;

  var B = window.SilikeDesktop; // Java 注入的 bridge
  var settings = {};
  try { settings = JSON.parse(B.getSettings()); } catch (e) {}
  var revision = 0;

  // ---- 壁纸主题定义 ----
  var WALLPAPERS = {
    ocean:    'radial-gradient(circle at 30% 20%, #1b3a5c 0%, #0b1420 60%, #05080d 100%)',
    aurora:   'linear-gradient(135deg, #0f2027 0%, #203a43 50%, #2c5364 100%)',
    sunset:   'linear-gradient(135deg, #2b1055 0%, #7597de 50%, #ff9a9e 100%)',
    forest:   'linear-gradient(160deg, #0b2015 0%, #16422e 60%, #08120d 100%)',
    midnight: 'linear-gradient(180deg, #0a0a12 0%, #1a1a2e 60%, #16213e 100%)',
    custom:   '' // 由 Java 设置为背景图片文件路径
  };

  // ---- 应用设置到 DOM ----
  function applyWallpaper() {
    var root = document.documentElement;
    var name = (B && B.getWallpaper()) || settings.wallpaper || 'ocean';
    var launcher = document.getElementById('launcher');
    if (!launcher) return;
    if (name === 'custom') {
      // 自定义壁纸：Java 把文件复制到应用私有目录后，通过 JS 设置
      var url = settings.custom_wallpaper_url;
      launcher.style.backgroundImage = url ? 'url("' + url + '")' : '';
      launcher.style.backgroundSize = 'cover';
      launcher.style.backgroundPosition = 'center';
    } else {
      launcher.style.backgroundImage = WALLPAPERS[name] || WALLPAPERS.ocean;
      launcher.style.backgroundSize = 'cover';
    }
  }

  function applyTheme() {
    var theme = (B && B.getTheme()) || settings.theme || 'dark';
    var root = document.documentElement;
    root.setAttribute('data-silike-theme', theme);
    // 覆盖 CSS 变量，不碰 silike.css 本体
    var vars = theme === 'light'
      ? { '--fg': '#1a1a1a', '--bg': 'rgba(255,255,255,.85)', '--card': 'rgba(255,255,255,.7)' }
      : theme === 'ocean'
      ? { '--fg': '#eaf6ff', '--bg': 'rgba(10,25,45,.6)', '--card': 'rgba(20,45,75,.55)' }
      : { '--fg': '#f2f2f7', '--bg': 'rgba(0,0,0,.45)', '--card': 'rgba(30,30,35,.6)' };
    Object.keys(vars).forEach(function (k) { root.style.setProperty(k, vars[k]); });
  }

  function applyDensity() {
    var n = (B && B.getDensity()) || settings.grid_density || 4;
    var list = document.getElementById('installed');
    if (list) { list.style.gridTemplateColumns = 'repeat(' + n + ', 1fr)'; }
  }

  function applyLabelSize() {
    var size = (B && B.getLabelSize()) || settings.label_size || 'normal';
    var map = { small: '11px', normal: '13px', large: '16px' };
    var root = document.documentElement;
    root.style.setProperty('--silike-label-size', map[size] || '13px');
    var labels = document.querySelectorAll('.app-name');
    for (var i = 0; i < labels.length; i++) labels[i].style.fontSize = map[size] || '13px';
  }

  function applyOrderAndHidden() {
    var list = document.getElementById('installed');
    if (!list) return;
    var order = [];
    try { order = JSON.parse((B && B.getOrder()) || '[]'); } catch (e) {}
    var hidden = [];
    try { hidden = JSON.parse((B && B.getHidden()) || '[]'); } catch (e) {}

    var apps = Array.prototype.slice.call(list.querySelectorAll('.app'));
    // 隐藏
    apps.forEach(function (el) {
      var id = el.getAttribute('data-bundle') || '';
      el.style.display = hidden.indexOf(id) >= 0 ? 'none' : '';
    });
    // 排序：order 中的按数组顺序，其余按原名
    if (order.length) {
      apps.sort(function (a, b) {
        var ia = order.indexOf(a.getAttribute('data-bundle'));
        var ib = order.indexOf(b.getAttribute('data-bundle'));
        if (ia < 0) ia = 9999;
        if (ib < 0) ib = 9999;
        return ia - ib;
      });
      apps.forEach(function (el) { list.appendChild(el); });
    }
  }

  function applyAll() {
    applyWallpaper(); applyTheme(); applyDensity(); applyLabelSize(); applyOrderAndHidden();
  }

  // ---- 长按图标弹出自定义菜单 ----
  function attachLongPress() {
    var list = document.getElementById('installed');
    if (!list || list.__lpAttached) return;
    list.__lpAttached = true;
    var timer = null, target = null;
    list.addEventListener('pointerdown', function (e) {
      var app = e.target.closest ? e.target.closest('.app') : null;
      if (!app) return;
      target = app;
      clearTimeout(timer);
      timer = setTimeout(function () { if (target) showAppMenu(target); }, 550);
    }, true);
    list.addEventListener('pointerup', clear, true);
    list.addEventListener('pointercancel', clear, true);
    function clear() { clearTimeout(timer); target = null; }
  }

  function showAppMenu(el) {
    var id = el.getAttribute('data-bundle') || '';
    var name = el.querySelector('.app-name') ? el.querySelector('.app-name').textContent : id;
    var existing = document.getElementById('silike-custom-menu');
    if (existing) existing.remove();
    var menu = document.createElement('div');
    menu.id = 'silike-custom-menu';
    menu.style.cssText = 'position:fixed;z-index:99999;left:50%;top:50%;transform:translate(-50%,-50%);'
      + 'background:rgba(20,22,30,.96);color:#fff;border:1px solid rgba(255,255,255,.15);'
      + 'border-radius:18px;padding:18px;min-width:260px;box-shadow:0 12px 40px rgba(0,0,0,.5);'
      + 'font:14px/1.5 system-ui,sans-serif;';
    menu.innerHTML = '<h3 style="margin:0 0 12px;font-size:16px">' + escapeHtml(name) + '</h3>'
      + '<div class="scm-actions"></div>'
      + '<button class="scm-close" style="margin-top:14px;width:100%;padding:8px;border:0;border-radius:10px;background:#3a3c46;color:#fff">关闭</button>';

    var acts = menu.querySelector('.scm-actions');
    var hidden = [];
    try { hidden = JSON.parse((B && B.getHidden()) || '[]'); } catch (e) {}
    var isHidden = hidden.indexOf(id) >= 0;

    addBtn(acts, isHidden ? '显示此 App' : '隐藏此 App', function () {
      hidden = hidden.filter(function (x) { return x !== id; });
      if (!isHidden) hidden.push(id);
      B.setHidden(JSON.stringify(hidden));
      close(); applyAll();
    });
    addBtn(acts, '上移', function () { move(id, -1); close(); });
    addBtn(acts, '下移', function () { move(id, 1); close(); });
    addBtn(acts, '设为壁纸…', function () { close(); B.pickWallpaper(); });

    document.body.appendChild(menu);
    menu.querySelector('.scm-close').onclick = close;
    menu.addEventListener('click', function (e) { if (e.target === menu) close(); });

    function close() { if (menu.parentNode) menu.parentNode.removeChild(menu); }
  }

  function addBtn(parent, text, fn) {
    var b = document.createElement('button');
    b.textContent = text;
    b.style.cssText = 'display:block;width:100%;margin:6px 0;padding:10px;border:0;border-radius:10px;'
      + 'background:rgba(255,255,255,.08);color:#fff;cursor:pointer;text-align:left';
    b.onclick = fn;
    parent.appendChild(b);
  }

  function move(id, dir) {
    var list = document.getElementById('installed');
    if (!list) return;
    var apps = Array.prototype.slice.call(list.querySelectorAll('.app'));
    var order = apps.map(function (el) { return el.getAttribute('data-bundle'); }).filter(Boolean);
    var i = order.indexOf(id);
    var j = i + dir;
    if (i < 0 || j < 0 || j >= order.length) return;
    var t = order[i]; order[i] = order[j]; order[j] = t;
    B.setOrder(JSON.stringify(order));
    applyOrderAndHidden();
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // ---- 桌面自定义设置面板（从下拉/按钮打开）----
  function openSettings() {
    var old = document.getElementById('silike-settings');
    if (old) { old.remove(); return; }
    var panel = document.createElement('div');
    panel.id = 'silike-settings';
    panel.style.cssText = 'position:fixed;z-index:99998;right:12px;top:12px;width:280px;'
      + 'background:rgba(20,22,30,.96);color:#fff;border:1px solid rgba(255,255,255,.15);'
      + 'border-radius:18px;padding:16px;box-shadow:0 12px 40px rgba(0,0,0,.5);font:13px/1.5 system-ui,sans-serif;';
    panel.innerHTML = '<h3 style="margin:0 0 10px">桌面自定义</h3>'
      + field('壁纸', 'wallpaper', ['ocean','aurora','sunset','forest','midnight','custom'])
      + field('主题', 'theme', ['dark','light','ocean'])
      + field('标签大小', 'label_size', ['small','normal','large'])
      + '<label>每行图标数: <input type="range" min="2" max="6" value="' + B.getDensity() + '" id="sc-density"></label>'
      + '<div style="margin-top:12px;display:flex;gap:8px">'
      + '<button id="sc-reset" style="flex:1;padding:8px;border:0;border-radius:10px;background:#5a3c3c;color:#fff">重置</button>'
      + '<button id="sc-close" style="flex:1;padding:8px;border:0;border-radius:10px;background:#3a3c46;color:#fff">关闭</button></div>';
    document.body.appendChild(panel);

    panel.querySelectorAll('select').forEach(function (sel) {
      sel.onchange = function () {
        var key = sel.getAttribute('data-key');
        if (key === 'wallpaper') B.setWallpaper(sel.value);
        else if (key === 'theme') B.setTheme(sel.value);
        else if (key === 'label_size') B.setLabelSize(sel.value);
        applyAll();
      };
    });
    panel.querySelector('#sc-density').oninput = function () { B.setDensity(+this.value); applyDensity(); };
    panel.querySelector('#sc-reset').onclick = function () { B.reset(); location.reload(); };
    panel.querySelector('#sc-close').onclick = function () { panel.remove(); };
  }

  function field(label, key, options) {
    var cur = B['get' + key.charAt(0).toUpperCase() + key.slice(1)] ?
      B['get' + key.charAt(0).toUpperCase() + key.slice(1)]() : '';
    var html = '<label style="display:block;margin:8px 0">' + label + ': <select data-key="' + key + '" style="margin-left:6px;background:#2a2c34;color:#fff;border:1px solid #444;border-radius:6px;padding:3px">';
    options.forEach(function (o) {
      html += '<option value="' + o + '"' + (o === cur ? ' selected' : '') + '>' + o + '</option>';
    });
    return html + '</select></label>';
  }

  // ---- 注入浮动设置按钮 ----
  function injectButton() {
    if (document.getElementById('silike-fab')) return;
    var b = document.createElement('button');
    b.id = 'silike-fab';
    b.textContent = '\u2699'; // 齿轮
    b.title = '桌面自定义';
    b.style.cssText = 'position:fixed;z-index:99997;right:14px;bottom:calc(14px + env(safe-area-inset-bottom));'
      + 'width:46px;height:46px;border-radius:50%;border:1px solid rgba(255,255,255,.2);'
      + 'background:rgba(30,32,40,.8);color:#fff;font-size:22px;backdrop-filter:blur(8px);';
    b.onclick = openSettings;
    document.body.appendChild(b);
  }

  // ---- 监听 Java 侧的设置变化回调 ----
  window.SilikeDesktop_onSettingsChanged = function () {
    revision++;
    try { settings = JSON.parse(B.getSettings()); } catch (e) {}
    applyAll();
  };
  // Java 侧通过 evaluateJavascript 调用 window.SilikeDesktop_onSettingsChanged()

  // ---- 启动：等 silike 的 Home 出现后应用 ----
  function boot() {
    var launcher = document.getElementById('launcher');
    if (!launcher || launcher.hidden) { setTimeout(boot, 200); return; }
    applyAll();
    attachLongPress();
    injectButton();
    // 监听应用列表变化（安装/卸载）后重新应用排序与隐藏
    var list = document.getElementById('installed');
    if (list && !list.__obs) {
      list.__obs = true;
      var mo = new MutationObserver(function () {
        clearTimeout(window.__scApplyTimer);
        window.__scApplyTimer = setTimeout(applyOrderAndHidden, 100);
      });
      mo.observe(list, { childList: true, subtree: false });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { setTimeout(boot, 300); });
  } else {
    setTimeout(boot, 300);
  }
})();
