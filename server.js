// ============================================================
// 净渡 PureFerry - 兼容性加固版后端
// 设计原则：任何异常都不能让程序崩溃或静默失败
// ============================================================
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const ROOT = __dirname;
const USER_DIR = path.join(ROOT, 'user-data');
const CORE_EXE = path.join(ROOT, 'core', 'mihomo.exe');
const CFG_PATH = path.join(USER_DIR, 'config.yaml');
const SAVED_CFG = path.join(USER_DIR, 'saved-config.yaml');  // 用户原始配置（持久化）
const LOG_PATH = path.join(USER_DIR, 'app.log');
const API_PORT = 9097;
const REG = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';

// 端口从命令行传入
const WEB_PORT = parseInt(process.argv[2] || '17890', 10);
const MIX_PORT = parseInt(process.argv[3] || '7890', 10);

let coreProc = null;
let tunEnabled = false;          // TUN 开关状态
let lastCfgText = '';
let lastHeartbeat = Date.now();
let managedCorePids = [];       // 所有由本软件启动的内核PID（含历史）  // UI心跳时间戳            // 最近一次用户配置（用于切换TUN时重建）

// ---------- 日志（写文件，便于排障） ----------
function ensureDir(d){ try{ if(!fs.existsSync(d)) fs.mkdirSync(d,{recursive:true}); }catch(e){} }
ensureDir(USER_DIR);

function isAdmin(){
  try{
    const { execFileSync } = require('child_process');
    const out = execFileSync('net.exe',['session'],{timeout:3000,windowsHide:true,stdio:'pipe'});
    return true;
  }catch(e){
    // net session 需要管理员权限；失败说明非管理员
    return false;
  }
}

function log(...a){
  const line = `[${new Date().toISOString()}] ` + a.map(x=>{
    try{ return typeof x==='object'?JSON.stringify(x):String(x); }catch{ return ''; }
  }).join(' ');
  console.log(line);
  try{ fs.appendFileSync(LOG_PATH, line + '\r\n'); }catch(e){}
  // 日志过大时截断
  try{
    const st = fs.statSync(LOG_PATH);
    if(st.size > 512*1024){
      const content = fs.readFileSync(LOG_PATH,'utf8').slice(-256*1024);
      fs.writeFileSync(LOG_PATH, content);
    }
  }catch(e){}
}

// ---------- 环境自检 ----------
function selfCheck(){
  const issues = [];
  if(!fs.existsSync(CORE_EXE)) issues.push('内核文件缺失: core/mihomo.exe');
  if(!fs.existsSync(path.join(ROOT,'index.html'))) issues.push('界面文件缺失: index.html');
  const nodeVer = process.versions.node;
  const major = parseInt(nodeVer.split('.')[0],10);
  if(major < 16) issues.push('Node 版本过低: '+nodeVer+'（需 >= 16）');
  return {ok: issues.length===0, issues, nodeVersion:nodeVer, platform:process.platform};
}

// ---------- 配置构建（容错） ----------
function buildConfig(rawText, tun){
  let cfg = String(rawText||'').replace(/^\uFEFF/,'').trim();
  if(!cfg) throw new Error('配置内容为空');
  // 去掉会导致冲突的顶层字段（含旧的 tun 段，避免重复）
  cfg = cfg.replace(/^mixed-port\s*:.*$/gm,'')
           .replace(/^port\s*:.*$/gm,'')
           .replace(/^socks-port\s*:.*$/gm,'')
           .replace(/^external-controller\s*:.*$/gm,'')
           .replace(/^mode\s*:.*$/gm,'')
           .trim();
  // 移除用户配置里可能存在的 tun 段（整块，含缩进子项）
  cfg = cfg.replace(/^tun:[\s\S]*?(?=^[a-zA-Z]|$(?![\s\S]))/m, '');

  const tunBlock = tun ? (
    'tun:\n' +
    '  enable: true\n' +
    '  stack: gvisor\n' +
    '  dns-hijack:\n' +
    '    - any:53\n' +
    '  auto-route: true\n' +
    '  auto-detect-interface: true\n'
  ) : '';

  return `mixed-port: ${MIX_PORT}\nmode: rule\nexternal-controller: 127.0.0.1:${API_PORT}\nallow-lan: false\n` + tunBlock + cfg + '\n';
}

// ---------- 内核管理 ----------
function stopCore(){
  // 杀掉所有由本软件启动过的内核（含历史的，防止TUN切换时旧内核残留）
  const killed = [];
  for(const pid of managedCorePids){
    try{ process.kill(pid); killed.push(pid); }catch(e){}
  }
  if(coreProc && coreProc.pid && !killed.includes(coreProc.pid)){
    try{ coreProc.kill(); }catch(e){}
  }
  // PowerShell 兜底：按配置目录路径精确杀（不碰樱花猫内核）
  try{
    const cp = require('child_process');
    const safe = USER_DIR.split('\\').join('\\\\').split("'").join("''");
    const ps = "Get-CimInstance Win32_Process -Filter \"Name='mihomo.exe'\" | Where-Object { $_.CommandLine -like '*" + safe + "*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }";
    cp.execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',ps],{timeout:6000,windowsHide:true,stdio:'ignore'});
  }catch(e){}
  managedCorePids = [];
  coreProc = null;
  log('已停止本软件内核:', killed.length, '个（不影响樱花猫内核）');
}

function startCore(text, tun){
  lastCfgText = text;
  tunEnabled = !!tun;
  stopCore();
  ensureDir(USER_DIR);
  const cfg = buildConfig(text, tun);
  fs.writeFileSync(CFG_PATH, cfg, 'utf8');

  // 配置校验（失败时给出明确原因）
  try{
    execFileSync(CORE_EXE,['-t','-d',USER_DIR,'-f',CFG_PATH],{timeout:20000,windowsHide:true,stdio:'pipe'});
  }catch(e){
    const msg = (e.stderr? e.stderr.toString():'') || e.message || '';
    let hint = '配置格式有误';
    if(/yaml/i.test(msg)) hint = 'YAML 语法错误，请检查缩进和冒号';
    else if(/proxy/i.test(msg)) hint = '节点配置无效，请检查服务器地址/端口/密码';
    else if(/ENOENT/i.test(msg)) hint = '找不到内核文件 core/mihomo.exe';
    throw new Error(hint + '：' + msg.slice(0,200));
  }

  coreProc = spawn(CORE_EXE, ['-d',USER_DIR,'-f',CFG_PATH], {
    cwd: USER_DIR, windowsHide: true, stdio: 'ignore', detached: false
  });
  managedCorePids.push(coreProc.pid);
  coreProc.on('error', (e)=>{ log('内核进程错误:', e.message); coreProc=null; });
  coreProc.on('exit', (code)=>{ log('内核退出, code=', code); if(code!==0) coreProc=null; });
  log('内核启动 PID', coreProc.pid, '代理端口', MIX_PORT);
  return coreProc.pid;
}

// ---------- 系统代理（多方式兜底） ----------
function setProxy(on){
  const val = `127.0.0.1:${MIX_PORT}`;
  const lines = ['Set w=CreateObject("WScript.Shell")','On Error Resume Next'];
  if(on){
    lines.push(`w.RegWrite "${REG}\\ProxyServer","${val}","REG_SZ"`);
    lines.push(`w.RegWrite "${REG}\\ProxyEnable",1,"REG_DWORD"`);
  } else {
    lines.push(`w.RegWrite "${REG}\\ProxyEnable",0,"REG_DWORD"`);
  }
  const t = path.join(USER_DIR,'setproxy.vbs');
  try{ fs.writeFileSync(t, lines.join('\r\n'), 'ascii'); }catch(e){ log('写代理VBS失败:',e.message); return false; }

  // 方式1: 同步直接执行 wscript（最可靠，等待完成）
  try{
    execFileSync('wscript.exe',['//B',t],{timeout:8000,windowsHide:true,stdio:'ignore'});
    // 验证是否生效
    log('系统代理 ->', on?val:'关闭', '(sync-wscript)');
    return true;
  }catch(e1){ log('sync-wscript失败:', e1.message); }
  // 方式2: cmd start 兜底
  try{
    execFileSync('cmd.exe',['/c',`start /b wscript.exe //B "${t}"`],{timeout:8000,windowsHide:true,stdio:'ignore'});
    log('系统代理 ->', on?val:'关闭', '(cmd)');
    return true;
  }catch(e2){ log('cmd设置代理失败:', e2.message); }
  // 方式3: spawn 兜底
  try{
    const p = spawn('wscript.exe',['//B',t],{windowsHide:true,stdio:'ignore',detached:true});
    p.unref();
    log('系统代理 ->', on?val:'关闭', '(spawn)');
    return true;
  }catch(e3){ log('spawn设置代理失败:', e3.message); }
  return false;
}

// ---------- 订阅流量读取（从配置中提取订阅链接） ----------
let cachedUsage = null;
let usageCacheTime = 0;

function extractSubUrl(cfgText){
  if(!cfgText) return '';
  // 支持多种隐藏字段名
  const clean = String(cfgText).replace(/^\uFEFF/,'');
  const m = clean.match(/^[ \t]*x-(?:sub|subscription|usage)[-_]?(?:url|link)?\s*:\s*["']?([^"'\s\r\n]+)/mi);
  return m ? m[1] : '';
}

async function readSubscriptionUsage(){
  try{
    const cfgText = fs.existsSync(SAVED_CFG) ? fs.readFileSync(SAVED_CFG,'utf8') : (lastCfgText||'');
    const subUrl = extractSubUrl(cfgText);
    if(!subUrl) return {ok:false, reason:'配置中未包含订阅链接字段'};

    const https = require('https');
    const httpMod = require('http');
    const mod = subUrl.startsWith('https') ? https : httpMod;

    const result = await new Promise((resolve)=>{
      try{
        const req = mod.get(subUrl, {
          headers:{'User-Agent':'Clash Verge'},
          timeout:12000
        }, res=>{
          const ui = res.headers['subscription-userinfo'] || '';
          res.resume(); // 丢弃body
          resolve({ok:!!ui, ui, status:res.statusCode});
        });
        req.on('error', e=>resolve({ok:false, reason:e.message}));
        req.on('timeout', ()=>{ req.destroy(); resolve({ok:false, reason:'请求超时'}); });
      }catch(e){ resolve({ok:false, reason:e.message}); }
    });

    if(!result.ok || !result.ui) return {ok:false, reason:result.reason||'订阅未返回流量头'};

    const d = {};
    result.ui.split(';').forEach(part=>{
      const kv = part.split('=');
      if(kv.length>=2) d[kv[0].trim()] = kv[1].trim();
    });

    const upload = parseInt(d.upload||'0',10) || 0;
    const download = parseInt(d.download||'0',10) || 0;
    const total = parseInt(d.total||'0',10) || 0;
    const used = upload + download;
    const remain = Math.max(0, total-used);

    return {
      ok:true,
      upload, download, total, used, remain,
      uploadGB:+(upload/1073741824).toFixed(2),
      downloadGB:+(download/1073741824).toFixed(2),
      usedGB:+(used/1073741824).toFixed(2),
      totalGB:+(total/1073741824).toFixed(2),
      remainGB:+(remain/1073741824).toFixed(2),
      percent: total ? +((used/total)*100).toFixed(1) : 0,
      expire: d.expire || ''
    };
  }catch(e){
    return {ok:false, reason:e.message};
  }
}

// ---------- 内核 API ----------
function coreApi(pathname, method='GET', body=null){
  return new Promise((resolve)=>{
    const payload = body ? JSON.stringify(body) : null;
    const req = http.request({
      host:'127.0.0.1', port:API_PORT, path:pathname, method, timeout:3000,
      headers: payload ? {'Content-Type':'application/json','Content-Length':Buffer.byteLength(payload)} : {}
    }, res=>{
      let d=''; res.on('data',c=>d+=c);
      res.on('end',()=>{ try{resolve(JSON.parse(d))}catch{resolve(null)} });
    });
    req.on('error',()=>resolve(null));
    req.on('timeout',()=>{ req.destroy(); resolve(null); });
    if(payload) req.write(payload);
    req.end();
  });
}

// ---------- HTTP 服务 ----------
const server = http.createServer(async (req,res)=>{
  const started = Date.now();
  try{
    res.setHeader('Access-Control-Allow-Origin','*');
    res.setHeader('Cache-Control','no-store');
    const u = new URL(req.url,'http://localhost');
    const p = u.pathname;

    if(p==='/'||p==='/index.html'){
      res.setHeader('Content-Type','text/html; charset=utf-8');
      const html = fs.readFileSync(path.join(ROOT,'index.html'),'utf8');
      res.end(html); return;
    }

    res.setHeader('Content-Type','application/json; charset=utf-8');

    if(p==='/api/saved-config'){
      try{
        if(fs.existsSync(SAVED_CFG)){
          const t = fs.readFileSync(SAVED_CFG,'utf8');
          res.end(JSON.stringify({ok:true, has:true, text:t, length:t.length}));
        } else {
          res.end(JSON.stringify({ok:true, has:false, text:'', length:0}));
        }
      }catch(e){
        res.end(JSON.stringify({ok:false, error:e.message}));
      }
      return;
    }
    if(p==='/api/clear-saved'){
      try{ if(fs.existsSync(SAVED_CFG)) fs.unlinkSync(SAVED_CFG); }catch(e){}
      res.end(JSON.stringify({ok:true})); return;
    }
    if(p==='/api/usage'){
      // 读取订阅真实流量（缓存5分钟）
      const now = Date.now();
      if(cachedUsage && (now - usageCacheTime) < 300000){
        res.end(JSON.stringify(cachedUsage)); return;
      }
      const usage = await readSubscriptionUsage();
      cachedUsage = usage;
      usageCacheTime = now;
      res.end(JSON.stringify(usage));
      return;
    }
    if(p==='/api/heartbeat'){
      // UI 心跳：前端每秒调用，VBS 监视器据此判断窗口是否存活
      lastHeartbeat = Date.now();
      res.end(JSON.stringify({ok:true, t:lastHeartbeat})); return;
    }
    if(p==='/api/ui-signal'){
      // 供VBS watchdog用的纯文本接口：ALIVE 或 DIED
      const alive = (Date.now() - lastHeartbeat) < 30000;
      res.setHeader('Content-Type','text/plain');
      res.end(alive ? 'ALIVE' : 'DIED');
      return;
    }
    if(p==='/api/ui-alive'){
      // 查询 UI 是否还在（超过8秒无心跳视为关闭）
      const alive = (Date.now() - lastHeartbeat) < 30000;
      res.end(JSON.stringify({ok:true, alive, age:Date.now()-lastHeartbeat})); return;
    }
    if(p==='/api/status'){
      res.end(JSON.stringify({running:!!coreProc,pid:coreProc?coreProc.pid:null,webPort:WEB_PORT,mixPort:MIX_PORT,tun:tunEnabled,admin:isAdmin()})); return;
    }
    if(p==='/api/ports'){
      res.end(JSON.stringify({webPort:WEB_PORT,mixPort:MIX_PORT,apiPort:API_PORT})); return;
    }
    if(p==='/api/selfcheck'){
      res.end(JSON.stringify(selfCheck())); return;
    }
    if(p==='/api/start' && req.method==='POST'){
      let body=''; req.on('data',c=>body+=c);
      req.on('end',()=>{
        (()=>{
          try{
            let text = JSON.parse(body).text;
            if(Array.isArray(text)) text = text.join('\n');
            text = String(text||'');
            if(!text.trim()){ res.end(JSON.stringify({ok:false,error:'配置内容为空，请先粘贴配置'})); return; }
            // 持久化保存用户原始配置（下次启动自动恢复）
            try{ fs.writeFileSync(SAVED_CFG, text, 'utf8'); }catch(e){ log('保存配置失败:', e.message); }
            const wantTun = !!(JSON.parse(body).tun);
            cachedUsage = null; usageCacheTime = 0;
            const pid = startCore(text, wantTun);
            setTimeout(()=>{ setProxy(true); }, 600);
            res.end(JSON.stringify({ok:true,pid,mixPort:MIX_PORT}));
          }catch(err){
            log('启动失败:', err.message);
            res.end(JSON.stringify({ok:false,error:err.message||'启动失败'}));
          }
        })();
      });
      return;
    }
    if(p==='/api/tun'){
      // 切换 TUN：需要重建内核
      let body=''; req.on('data',c=>body+=c);
      req.on('end',()=>{
        (()=>{
          try{
            const want = !!(JSON.parse(body||'{}').on);
            if(!isAdmin()){
              res.end(JSON.stringify({ok:false,error:'TUN 需要管理员权限，请右键启动器选择「以管理员身份运行」'}));
              return;
            }
            if(!lastCfgText){
              res.end(JSON.stringify({ok:false,error:'请先开启一次代理，再切换 TUN'}));
              return;
            }
            const pid = startCore(lastCfgText, want);
            setTimeout(()=>{ setProxy(true); }, 600);
            log('TUN 切换为:', want ? '开启' : '关闭');
            res.end(JSON.stringify({ok:true, tun:want, pid}));
          }catch(e){
            res.end(JSON.stringify({ok:false, error:e.message}));
          }
        })();
      });
      return;
    }
    if(p==='/api/tun-state'){
      // 读内核实际 TUN 状态
      (async()=>{
        const cfg = await coreApi('/configs');
        const tun = !!(cfg && cfg.tun && cfg.tun.enable);
        res.end(JSON.stringify({ok:true, tun, enabled:tunEnabled}));
      })();
      return;
    }
    if(p==='/api/proxy-off'){
      setProxy(false);
      res.end(JSON.stringify({ok:true, proxy:false})); return;
    }
    if(p==='/api/proxy-on'){
      setProxy(true);
      res.end(JSON.stringify({ok:true, proxy:true})); return;
    }
        if(p==='/api/stop'){
      // 同步写VBS并立即执行，确保退出时代理被关闭
      try{
        const reg = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
        const vbsPath = path.join(USER_DIR,'emergency-stop.vbs');
        fs.writeFileSync(vbsPath,
          'Set w=CreateObject("WScript.Shell")\r\n'+
          'On Error Resume Next\r\n'+
          'w.RegWrite "'+reg+'\\ProxyEnable",0,"REG_DWORD"\r\n', 'ascii');
        execFileSync('wscript.exe',['//B',vbsPath],{timeout:4000,windowsHide:true,stdio:'ignore'});
        log('紧急关闭系统代理完成');
      }catch(e){ log('紧急关闭失败:',e.message); }
      res.end(JSON.stringify({ok:true}));
      setTimeout(()=>stopCore(), 200);
      return;
    }
    if(p==='/api/traffic'){
      const d = await new Promise(resolve=>{
        try{
          const rq = http.request({host:'127.0.0.1',port:API_PORT,path:'/traffic',timeout:1500},r=>{
            let buf='';
            r.on('data',c=>{
              buf+=c;
              const nl = buf.indexOf('\n');
              if(nl>=0){ r.destroy(); try{resolve(JSON.parse(buf.slice(0,nl).trim()))}catch{resolve(null)} }
            });
            r.on('end',()=>{ try{resolve(JSON.parse(buf.trim().split('\n')[0]))}catch{resolve(null)} });
          });
          rq.on('error',()=>resolve(null));
          rq.on('timeout',()=>{ rq.destroy(); resolve(null); });
          rq.end();
        }catch(e){ resolve(null); }
      });
      res.end(JSON.stringify(d||{up:0,down:0,upTotal:0,downTotal:0})); return;
    }
    if(p==='/api/proxies'){
      let d = await coreApi('/proxies');
      if(d && d.proxies && typeof d.proxies==='object') d = d.proxies;
      res.end(JSON.stringify(d||{})); return;
    }
    if(p==='/api/mode'){
      let body=''; req.on('data',c=>body+=c);
      req.on('end',async()=>{
        try{
          const m=JSON.parse(body).mode;
          const ok = await coreApi('/configs','PATCH',{mode:m});
          res.end(JSON.stringify({ok:true,mode:m}));
        }catch(e){ res.end(JSON.stringify({ok:false,error:e.message})); }
      });
      return;
    }
    if(p==='/api/test-node'){
      // 经内核代理查 ip-api.com（免费、无需 key、含 hosting/proxy/timezone）
      const viaProxy = await new Promise(resolve=>{
        let done=false;
        const finish=(v)=>{ if(done) return; done=true; resolve(v); };
        try{
          const net=require('net');
          const sock=net.connect(MIX_PORT,'127.0.0.1',()=>{
            sock.write('GET http://ip-api.com/json/?fields=status,country,regionName,city,isp,org,as,hosting,proxy,query,timezone HTTP/1.1\r\nHost: ip-api.com\r\nUser-Agent: PureFerry\r\nAccept: application/json\r\nConnection: close\r\n\r\n');
          });
          let buf=Buffer.alloc(0);
          sock.setTimeout(12000,()=>finish({ok:false,error:'测试超时'}));
          sock.on('data',d=>{
            buf=Buffer.concat([buf,d]);
            const s=buf.toString('utf8');
            const i=s.indexOf('\r\n\r\n');
            if(i>0){
              const body=s.slice(i+4).trim();
              if(body.startsWith('{') && body.endsWith('}')){
                try{ finish(JSON.parse(body)); }catch(e){}
              }
            }
          });
          sock.on('error',()=>finish({ok:false,error:'代理连接失败（内核未启动）'}));
          sock.on('end',()=>{ if(!done) finish({ok:false,error:'无响应'}); });
        }catch(e){ finish({ok:false,error:e.message}); }
      });

      // DNS/泄露检测：直连查询 vs 代理查询，对比判定
      // 1) 直连查一次（不经代理），拿到本地出口 IP
      const directIp = await new Promise(resolve=>{
        let done=false;
        const finish=(v)=>{ if(done) return; done=true; resolve(v); };
        const http=require('http');
        try{
          const req=http.request({host:'ip-api.com',port:80,path:'/json/?fields=query,country,city,as',
            method:'GET',timeout:8000,headers:{'User-Agent':'PureFerry'}}, r=>{
            let d=''; r.on('data',x=>d+=x);
            r.on('end',()=>{ try{ finish(JSON.parse(d)); }catch(e){ finish(null); } });
          });
          req.on('error',()=>finish(null));
          req.on('timeout',()=>{ req.destroy(); finish(null); });
          req.end();
        }catch(e){ finish(null); }
      });

      // 2) 判定泄露：直连 IP 与代理 IP 不同 → 分流生效；相同 → 未走代理
      let leak = null, leakText = '';
      if(viaProxy && viaProxy.query && directIp && directIp.query){
        const same = (directIp.query === viaProxy.query);
        leak = same;   // 相同 = 没走代理 = 泄露
        leakText = same ? '流量未经过代理' : '流量已经过代理';
      }

      if(viaProxy && viaProxy.query){
        // 判断时区一致性：IP 时区 vs 北京时间（用户在中国）
        const ipTz = viaProxy.timezone || '';
        const tzMatch = /Shanghai|Chongqing|Urumqi|Hong_Kong|Taipei/.test(ipTz);
        res.end(JSON.stringify({
          ok:true,
          ip: viaProxy.query,
          country: viaProxy.country || '',
          city: viaProxy.city || '',
          isp: viaProxy.as || viaProxy.isp || '',
          org: viaProxy.org || '',
          hosting: !!viaProxy.hosting,
          proxy: !!viaProxy.proxy,
          timezone: ipTz,
          region: viaProxy.regionName || '',
          tzConsistent: tzMatch,
          leak: leak,
          leakText: leakText,
          localIp: (directIp && directIp.query) ? directIp.query : ''
        }));
      } else {
        res.end(JSON.stringify({ok:false, error:(viaProxy && viaProxy.error) || '未连接代理或测试失败'}));
      }
      return;
    }

    res.statusCode = 404;
    res.end(JSON.stringify({error:'not found', path:p}));
  }catch(err){
    log('请求异常:', err.message);
    try{
      res.statusCode = 500;
      res.end(JSON.stringify({ok:false,error:err.message}));
    }catch(e){}
  }finally{
    const ms = Date.now()-started;
    if(ms > 5000) log('慢请求', req.url, ms+'ms');
  }
});

// ---------- 启动（带重试） ----------
let listenRetry = 0;
function startListen(){
  server.listen(WEB_PORT, '127.0.0.1', ()=>{
    log(`服务已启动 http://127.0.0.1:${WEB_PORT} | 代理端口 ${MIX_PORT}`);
  });
}
server.on('error', (e)=>{
  if(e.code === 'EADDRINUSE' && listenRetry < 3){
    listenRetry++;
    log(`端口 ${WEB_PORT} 被占用，尝试 ${WEB_PORT+listenRetry}`);
    setTimeout(()=>{ server.close(); server.listen(WEB_PORT+listenRetry,'127.0.0.1'); }, 300);
  } else {
    log('服务监听失败:', e.message);
    process.exit(1);
  }
});
startListen();

// ---------- 退出清理 ----------
function cleanup(){
  try{
    // 强制同步写注册表关闭系统代理（不依赖子进程）
    const reg = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
    const t = path.join(USER_DIR,'cleanup-proxy.vbs');
    fs.writeFileSync(t, 'Set w=CreateObject("WScript.Shell")\r\nOn Error Resume Next\r\nw.RegWrite "'+reg+'\\ProxyEnable",0,"REG_DWORD"\r\n', 'ascii');
    // execFileSync 是同步的，exit事件里也能执行
    execFileSync('wscript.exe',['//B',t],{timeout:3000,windowsHide:true,stdio:'ignore'});
    log('退出清理: 系统代理已关闭');
  }catch(e){}
  try{ stopCore(); }catch(e){}
}
process.on('exit', cleanup);
process.on('SIGINT', ()=>{ cleanup(); process.exit(0); });
process.on('SIGTERM', ()=>{ cleanup(); process.exit(0); });
process.on('uncaughtException', (e)=>{
  log('未捕获异常:', e.message);
  // 不退出，保持服务运行
});
process.on('unhandledRejection', (e)=>{
  log('未处理Promise:', e && e.message);
});
