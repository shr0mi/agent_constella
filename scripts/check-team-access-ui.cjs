// Focused signup/assignment UI check; synthetic users, no cloud writes or provider calls.
const {app,BrowserWindow,ipcMain}=require('electron')
const {mkdtempSync,rmSync,writeFileSync,mkdirSync}=require('node:fs')
const {tmpdir}=require('node:os')
const {join,resolve}=require('node:path')
const {randomUUID}=require('node:crypto')
const assert=require('node:assert/strict')
const root=resolve(__dirname,'..'),data=mkdtempSync(join(tmpdir(),'constella-access-'))
app.setPath('userData',data)
let win,state
const prefix=process.env.CONSTELLA_TEAM_SCREENSHOT,requests=[],auth=[],errors=[]
app.whenReady().then(async()=>{
  const {tsImport}=require('tsx/esm/api')
  const {channels:c}=await tsImport(join(root,'src/shared/ipc.ts'),__filename)
  const ids=Array.from({length:12},()=>randomUUID()),[org,admin,senior,junior,project,task,runner,start,page,styles,review,end]=ids
  state={config:{url:'https://fixture.supabase.co',publicKey:'sb_publishable_fixture_not_a_real_key',dashboardUrl:'https://supabase.com/dashboard'},organizations:[],members:[],invitations:[],runners:[],projects:[],tasks:[],jobs:[],events:[],localProjects:[],bindings:[],syncing:false}
  for(const channel of Object.values(c)){
    if(channel.endsWith(':changed')||channel.endsWith(':updated'))continue
    ipcMain.handle(channel,async(_event,input)=>{
      let value
      if(channel===c.teamGet)value=state
      else if(channel===c.teamSignUp){auth.push(input);value={message:'Check your email to confirm your account, then sign in here.'}}
      else if(channel===c.teamCommand||channel===c.teamRpc){requests.push(input);value={}}
      else if(channel===c.workspaceSnapshot)value={revision:1,projects:[],tasks:[],workflows:[]}
      else if(channel===c.state)value={session:{id:randomUUID(),workspace:'/fixture',createdAt:new Date().toISOString(),runs:[]}}
      else if(channel===c.diagnostics)value={transport:'Native CLI terminal',cliVersion:'Fixture',runtimePath:'',auth:{status:'unknown',detail:'Fixture'},models:[],providers:[],checkedAt:new Date().toISOString()}
      else if(channel===c.nodeSessions||channel===c.terminalList)value=[]
      return {ok:true,value}
    })
  }
  win=new BrowserWindow({width:1440,height:800,show:false,webPreferences:{preload:join(root,'out/preload/index.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}})
  win.webContents.on('console-message',(_e,d)=>{if(d.level==='error')errors.push(d.message)})
  await win.loadFile(join(root,'out/renderer/index.html'),{hash:'/team'})
  const run=code=>win.webContents.executeJavaScript(code)
  await run(`{const s=document.createElement('style');s.textContent='*,*::before,*::after{animation:none!important;transition:none!important;scroll-behavior:auto!important}';document.head.append(s)}`)
  async function until(code){for(let i=0;i<100;i++){try{if(await run(code))return}catch{}await new Promise(r=>setTimeout(r,25))}throw Error('UI condition: '+code)}
  async function input(selector,value){await run(`{const el=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(el.tagName==='SELECT'?HTMLSelectElement.prototype:el.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event(el.tagName==='SELECT'?'change':'input',{bubbles:true}))}`)}
  async function selectNode(id){await input('.team-workflow>label select',id);await until(`document.querySelector('.team-node-editor h3')?.textContent===${JSON.stringify(id===page?'Build page':'Build styles')}`)}
  async function capture(name,selector){if(!prefix)return;mkdirSync(resolve(prefix,'..'),{recursive:true});for(const [kind,width,height] of [['desktop',1440,800],['narrow',1000,740]]){win.setContentSize(width,height);await run(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'start'});new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))`);writeFileSync(prefix+'.'+name+'.'+kind+'.png',(await win.webContents.capturePage()).toPNG())}}
  await until(`document.body.textContent.includes('Sign in to collaborate')`)
  await run(`document.querySelector('.team-auth-nav a[href="#/team/signup"]').click()`)
  await until(`document.body.textContent.includes('Create your AgentConstella account')`)
  await capture('signup','.team-auth')
  await input('#team-auth-email','new@example.test');await input('#team-auth-password','fixture-password');await input('#team-auth-confirm','different-password')
  await run(`document.querySelector('.team-auth form').requestSubmit()`)
  await until(`document.body.textContent.includes('passwords do not match')`);assert.equal(auth.length,0)
  await input('#team-auth-confirm','fixture-password');await run(`document.querySelector('.team-auth form').requestSubmit()`)
  await until(`document.body.textContent.includes('Check your email to confirm')`);assert.equal(auth.length,1);assert.deepEqual(Object.keys(auth[0]).sort(),['email','password'])
  const graph={viewport:{x:0,y:0,zoom:1},nodes:[{id:start,type:'start',position:{x:0,y:100},data:{title:'Start'}},{id:page,type:'agent',position:{x:250,y:0},data:{title:'Build page',prompt:'Create the demo page.',acceptanceCriteria:'Page works.',profileId:null,skillIds:[],acceptance:'manual'}},{id:styles,type:'agent',position:{x:250,y:200},data:{title:'Build styles',prompt:'Create the stylesheet.',acceptanceCriteria:'Styles work.',profileId:null,skillIds:[],acceptance:'manual'}},{id:review,type:'review',position:{x:500,y:100},data:{title:'Review',instructions:'Check both contributions.'}},{id:end,type:'end',position:{x:750,y:100},data:{title:'End'}}],edges:[[start,page],[start,styles],[page,review],[styles,review],[review,end]].map(([source,target])=>({id:randomUUID(),source,target}))}
  const workflow={projectId:project,taskId:task,revision:1,graphRevision:1,phase:'idle',nodes:Object.fromEntries(graph.nodes.map(n=>[n.id,{id:n.id,type:n.type,title:n.data.title,signature:'fixture',status:n.type==='agent'?'ready':n.type==='start'?'completed':'pending'}])),evidence:{},summary:{accepted:0,total:4,blockers:[]},updatedAt:new Date().toISOString()}
  state={...state,user:{id:admin,email:'faiaz@example.test'},organizations:[{id:org,name:'Demo team',owner_user_id:admin}],members:[{organization_id:org,user_id:admin,email:'faiaz@example.test',role:'admin'},{organization_id:org,user_id:senior,email:'senior@example.test',role:'member',level:'senior'},{organization_id:org,user_id:junior,email:'junior@example.test',role:'member',level:'junior'}],projects:[{id:project,organization_id:org,name:'Team demo',repository_url:'https://example.test/demo',target_branch:'faiaz',runner_id:runner,revision:1,snapshot:{},execution_mode:'distributed',lease_expires_at:null,last_synced_at:null}],tasks:[{id:task,project_id:project,organization_id:org,local_id:task,title:'Build the demo',description:'Work on assigned nodes.',acceptance_criteria:'Combined page works.',dependency_ids:[],required_files:[],revision:1,input_version:1,graph_version:1,status:'todo',graph,workflow,result:null,created_by:admin,updated_at:new Date().toISOString()}],runners:[{id:runner,organization_id:org,owner_user_id:admin,name:'My computer',enabled:true,last_seen_at:new Date().toISOString()}],localProjects:[{id:project,name:'Demo checkout'}],bindings:[{projectId:project,localProjectId:project,runnerId:runner,enabled:true}],nodeAssignments:[{task_id:task,node_id:page,assignee_id:junior,revision:1},{task_id:task,node_id:styles,assignee_id:senior,revision:1}],attempts:[],devices:[{project_id:project,runner_id:runner,organization_id:org}]}
  win.webContents.send(c.teamChanged,state);await until(`location.hash==='#/team' && document.body.textContent.includes('Demo team settings')`)
  await run(`document.querySelector('.team-settings').open=true`);await capture('hierarchy','.team-settings')
  await run(`document.querySelector('.team-settings').open=false`)
  await selectNode(page);await input('.team-node-assignment select',admin)
  await until(`document.body.textContent.includes('Shared request applied.')`);assert.equal(requests.at(-1).action,'node.assign');assert.equal(requests.at(-1).payload.assigneeId,admin);assert.equal(requests.at(-1).payload.expectedAssignmentRevision,1)
  state={...state,user:{id:senior,email:'senior@example.test'},runners:state.runners.map(r=>({...r,owner_user_id:senior}))};win.webContents.send(c.teamChanged,state)
  await until(`document.querySelector('.team-identity')?.textContent.includes('senior@example.test')`)
  await selectNode(page);assert.equal(await run(`document.querySelector('.team-node-editor>label textarea').readOnly`),false)
  await capture('senior-edits-junior','.team-node-editor')
  state={...state,user:{id:junior,email:'junior@example.test'},runners:state.runners.map(r=>({...r,owner_user_id:junior}))};win.webContents.send(c.teamChanged,state)
  await until(`document.querySelector('.team-identity')?.textContent.includes('junior@example.test')`)
  await selectNode(page);assert.equal(await run(`document.querySelector('.team-node-editor>label textarea').readOnly`),false)
  await selectNode(styles);assert.equal(await run(`document.querySelector('.team-node-editor>label textarea').readOnly`),true)
  assert(await run(`Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Run this node here').disabled`))
  await capture('junior-protected','.team-node-editor')
  assert.deepEqual(errors,[])
  console.log('Focused access UI passed: signup route/confirmation/password match, assignment payload, Senior edits Junior, Junior own edits, Senior node protected. No cloud writes.')
  win.destroy();rmSync(data,{recursive:true,force:true});app.exit(0)
}).catch(e=>{console.error(e,errors);win?.destroy();rmSync(data,{recursive:true,force:true});app.exit(1)})
