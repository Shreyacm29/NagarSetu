const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = __dirname;
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const DB_FILE = path.join(DATA_DIR, 'store.json');
const PORT = Number(process.env.PORT || 3001);
const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
if (!!SUPABASE_URL !== !!SUPABASE_SERVICE_ROLE_KEY) throw new Error('Set both SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY, or leave both unset.');
const MIME = { '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.json':'application/json; charset=utf-8', '.png':'image/png', '.jpg':'image/jpeg', '.svg':'image/svg+xml', '.ico':'image/x-icon' };

fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(DB_FILE)) fs.writeFileSync(DB_FILE, JSON.stringify({ users: [], complaints: [] }, null, 2));
let dbState = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
let writeQueue = Promise.resolve();
const readDb = () => dbState;
const supabaseRequest = (route, options={}) => fetch(`${SUPABASE_URL}/rest/v1/${route}`, { ...options, headers:{ apikey:SUPABASE_SERVICE_ROLE_KEY, Authorization:`Bearer ${SUPABASE_SERVICE_ROLE_KEY}`, 'Content-Type':'application/json', ...(options.headers||{}) } });
async function initializeStore(){
  if(!SUPABASE_URL)return;
  const response=await supabaseRequest('nagarsetu_state?id=eq.main&select=data');
  if(!response.ok)throw new Error(`Supabase read failed (${response.status}). Run supabase/schema.sql and verify the private Supabase environment variables.`);
  const rows=await response.json();
  if(rows.length){dbState=rows[0].data;fs.writeFileSync(DB_FILE,JSON.stringify(dbState,null,2));}
  else await persistRemote(dbState);
}
async function persistRemote(snapshot){
  const response=await supabaseRequest('nagarsetu_state?on_conflict=id',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify({id:'main',data:snapshot,updated_at:new Date().toISOString()})});
  if(!response.ok)throw new Error(`Supabase save failed (${response.status}). Check the database table and service key.`);
}
function writeDb(db){dbState=db;const snapshot=structuredClone(db);fs.writeFileSync(DB_FILE,JSON.stringify(snapshot,null,2));if(SUPABASE_URL){writeQueue=writeQueue.catch(()=>{}).then(()=>persistRemote(snapshot));return writeQueue;}return Promise.resolve();}
const json = (res, code, value) => { res.writeHead(code, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' }); res.end(JSON.stringify(value)); };
const parseBody = req => new Promise((resolve, reject) => {
  let raw = ''; req.on('data', chunk => { raw += chunk; if (raw.length > 2_000_000) req.destroy(); });
  req.on('end', () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch { reject(new Error('Invalid JSON body')); } }); req.on('error', reject);
});
const safeUser = user => ({ id: user.id, name: user.name, email: user.email, phone:user.phone || '', role: user.role });
const tokenFor = user => { const payload = Buffer.from(JSON.stringify({ sub:user.id, role:user.role, exp:Date.now()+1000*60*60*24*7 })).toString('base64url'); const secret = process.env.NAGARSETU_SECRET || 'local-development-secret-change-before-deploy'; const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url'); return `${payload}.${sig}`; };
function auth(req, role) {
  const value = req.headers.authorization || ''; const token = value.startsWith('Bearer ') ? value.slice(7).split('.') : [];
  if (token.length !== 2) return null;
  const secret = process.env.NAGARSETU_SECRET || 'local-development-secret-change-before-deploy';
  const expected = crypto.createHmac('sha256', secret).update(token[0]).digest(); let actual;
  try { actual = Buffer.from(token[1], 'base64url'); } catch { return null; }
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null;
  try { const payload = JSON.parse(Buffer.from(token[0], 'base64url').toString()); if (payload.exp < Date.now() || (role && payload.role !== role)) return null; return payload; } catch { return null; }
}
const clean = c => ({ id:c.id, title:c.title, category:c.category, location:c.location, description:c.description, photo:c.photo || null, priority:c.priority || 'Normal', status:c.status, votes:c.votes || 0, createdAt:c.createdAt, updatedAt:c.updatedAt });
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`); const route = url.pathname;
  if (req.method === 'GET' && route === '/api/health') return json(res, 200, { ok:true, service:'NagarSetu API' });
  if (process.env.SITE_MAINTENANCE === 'true') {
    if (route.startsWith('/api/')) return json(res, 503, { error:'NagarSetu is temporarily unavailable while its safety review is in progress.' });
    res.writeHead(503, { 'Content-Type':'text/html; charset=utf-8', 'Cache-Control':'no-store', 'Retry-After':'3600' });
    return res.end(fs.readFileSync(path.join(ROOT, 'maintenance.html')));
  }
  try {
    if (req.method === 'POST' && route === '/api/auth/register') {
      const body = await parseBody(req); const name = String(body.name || '').trim(); const email = String(body.email || '').trim().toLowerCase(); const phone=String(body.phone||'').trim(); const password = String(body.password || '');
      if (name.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^[6-9][0-9]{9}$/.test(phone) || password.length < 8) return json(res, 400, { error:'Enter a name, valid email, 10-digit mobile number, and password with at least 8 characters.' });
      const db = readDb(); if (db.users.some(u => u.email === email)) return json(res, 409, { error:'An account with that email already exists.' });
      const salt = crypto.randomBytes(16).toString('hex'); const hash = crypto.scryptSync(password, salt, 64).toString('hex');
      const user = { id:crypto.randomUUID(), name, email, phone, salt, hash, role:'citizen', createdAt:new Date().toISOString() }; db.users.push(user); await writeDb(db);
      return json(res, 201, { token:tokenFor(user), user:safeUser(user) });
    }
    if (req.method === 'POST' && route === '/api/auth/login') {
      const body = await parseBody(req); const email = String(body.email || '').trim().toLowerCase(); const password = String(body.password || ''); const user = readDb().users.find(u => u.email === email);
      if (!user || !crypto.timingSafeEqual(Buffer.from(user.hash, 'hex'), crypto.scryptSync(password, user.salt, 64))) return json(res, 401, { error:'Email or password is incorrect.' });
      return json(res, 200, { token:tokenFor(user), user:safeUser(user) });
    }
    if (req.method === 'POST' && route === '/api/admin/setup') {
      const setupKey = process.env.NAGARSETU_ADMIN_SETUP_KEY || (process.env.NODE_ENV !== 'production' ? 'local-admin-setup-key' : ''); if (!setupKey || req.headers['x-setup-key'] !== setupKey) return json(res, 403, { error:'Admin setup is disabled or the setup key is invalid.' });
      const body=await parseBody(req),name=String(body.name||'').trim(),email=String(body.email||'').trim().toLowerCase(),password=String(body.password||'');
      if(name.length<2||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||password.length<12)return json(res,400,{error:'Provide a name, valid email, and password of at least 12 characters.'});
      const db=readDb();if(db.users.some(u=>u.role==='admin'))return json(res,409,{error:'An admin account has already been created.'});let user=db.users.find(u=>u.email===email);const salt=crypto.randomBytes(16).toString('hex'),hash=crypto.scryptSync(password,salt,64).toString('hex');if(user){user.name=name;user.salt=salt;user.hash=hash;user.role='admin';}else{user={id:crypto.randomUUID(),name,email,salt,hash,role:'admin',createdAt:new Date().toISOString()};db.users.push(user);}await writeDb(db);return json(res,201,{token:tokenFor(user),user:safeUser(user)});
    }
    if (req.method === 'GET' && route === '/api/auth/me') { const session = auth(req); if (!session) return json(res, 401, { error:'Please sign in.' }); const user = readDb().users.find(u => u.id === session.sub); return user ? json(res, 200, { user:safeUser(user) }) : json(res, 401, { error:'Account not found.' }); }
    if (req.method === 'GET' && route === '/api/admin/summary') { if(!auth(req,'admin'))return json(res,403,{error:'Admin access required.'}); const complaints=readDb().complaints; return json(res,200,{total:complaints.length,pending:complaints.filter(c=>c.status==='Pending').length,inProgress:complaints.filter(c=>c.status==='In Progress').length,resolved:complaints.filter(c=>c.status==='Resolved').length}); }
    if (req.method === 'GET' && route === '/api/admin/complaints') {
      if (!auth(req, 'admin')) return json(res, 403, { error: 'Admin access required.' });
      const db = readDb();
      const usersById = new Map(db.users.map(user => [user.id, user]));
      const complaints = db.complaints
        .slice()
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map(complaint => {
          const reporter = usersById.get(complaint.userId);
          return { ...clean(complaint), reporterEmail: reporter?.email || 'Unavailable' };
        });
      return json(res, 200, { complaints });
    }
    if (req.method === 'GET' && route === '/api/complaints') { const db = readDb(); let list = db.complaints; const session = auth(req); if (url.searchParams.get('mine') === 'true') { if (!session) return json(res, 401, { error:'Please sign in.' }); list = list.filter(c => c.userId === session.sub); } if (url.searchParams.has('status')) list = list.filter(c => c.status === url.searchParams.get('status')); if (url.searchParams.has('category')) list = list.filter(c => c.category === url.searchParams.get('category')); return json(res, 200, { complaints:list.sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).map(clean) }); }
    if (req.method === 'POST' && route === '/api/complaints') {
      const session = auth(req); if (!session) return json(res, 401, { error:'Sign in to submit a complaint.' }); const body = await parseBody(req);
      const title=String(body.title||'').trim(), category=String(body.category||'').trim(), location=String(body.location||'').trim(), description=String(body.description||'').trim(), photo=String(body.photo||''), priority=body.priority==='Urgent'?'Urgent':'Normal';
      if (title.length < 5 || !category || location.length < 3 || description.length < 10) return json(res, 400, { error:'Add a title, category, location, and description (at least 10 characters).' });
      if(photo&&(!/^data:image\/(jpeg|png|webp);base64,/.test(photo)||photo.length>1_400_000))return json(res,400,{error:'Photo must be JPG, PNG, or WebP and no larger than 1 MB.'});
      const db=readDb(); let id; do{id=`NS-${new Date().getFullYear()}-${crypto.randomInt(1000,10000)}`}while(db.complaints.some(x=>x.id===id)); const c={ id, title, category, location, description, photo:photo||null, priority, status:'Pending', votes:0, userId:session.sub, createdAt:new Date().toISOString(), updatedAt:new Date().toISOString() }; db.complaints.push(c); await writeDb(db); return json(res, 201, { complaint:clean(c) });
    }
    const supportMatch = route.match(/^\/api\/complaints\/([^/]+)\/support$/);
    if (req.method === 'POST' && supportMatch) { const session=auth(req); if(!session)return json(res,401,{error:'Sign in to support a complaint.'}); const db=readDb(),c=db.complaints.find(x=>x.id===decodeURIComponent(supportMatch[1])); if(!c)return json(res,404,{error:'Complaint not found.'}); c.voters ||= []; if(c.voters.includes(session.sub))return json(res,409,{error:'You already supported this complaint.'}); c.voters.push(session.sub); c.votes=c.voters.length; await writeDb(db); return json(res,200,{complaint:clean(c)}); }
    const match = route.match(/^\/api\/complaints\/([^/]+)$/);
    if (req.method === 'GET' && match) { const c=readDb().complaints.find(x=>x.id===decodeURIComponent(match[1])); return c ? json(res,200,{complaint:clean(c)}) : json(res,404,{error:'Complaint not found.'}); }
    if (req.method === 'PATCH' && match) { const session=auth(req,'admin'); if(!session)return json(res,403,{error:'Admin access required.'}); const body=await parseBody(req); if(!['Pending','In Progress','Resolved'].includes(body.status))return json(res,400,{error:'Invalid complaint status.'}); const db=readDb(),c=db.complaints.find(x=>x.id===decodeURIComponent(match[1])); if(!c)return json(res,404,{error:'Complaint not found.'}); c.status=body.status;c.updatedAt=new Date().toISOString();await writeDb(db);return json(res,200,{complaint:clean(c)}); }
    if (req.method === 'GET' && route.startsWith('/api/')) return json(res,404,{error:'API route not found.'});
    const requested = route === '/' ? '/index.html' : decodeURIComponent(route); const file = path.resolve(ROOT, `.${requested}`);
    if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return json(res,404,{error:'Page not found.'});
    res.writeHead(200, { 'Content-Type':MIME[path.extname(file)] || 'application/octet-stream' }); fs.createReadStream(file).pipe(res);
  } catch (error) { console.error(error); json(res, 500, { error:'Server error.' }); }
});
initializeStore().then(()=>server.listen(PORT, () => console.log(`NagarSetu running at http://localhost:${PORT}`))).catch(error=>{console.error(error.message);process.exitCode=1});
