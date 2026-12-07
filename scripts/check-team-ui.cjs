// Renderer/preload integration check. Synthetic team data; no provider or cloud writes.
const {app,BrowserWindow,ipcMain}=require('electron')
const {mkdirSync,writeFileSync,mkdtempSync,rmSync}=require('node:fs')
const {join,resolve}=require('node:path')
const {tmpdir}=require('node:os')
const {randomUUID}=require('node:crypto')
const assert=require('node:assert/strict')
const capture=require('./ui-capture.cjs')
const root=resolve(__dirname,'..'), data=mkdtempSync(join(tmpdir(),'constella-team-ui-'))
app.setPath('userData',data)
const ids=Array.from({length:9},()=>randomUUID())
const [org,user,project,task,runner,start,agent,review,end]=ids
const config={url:'https://fixture.supabase.co',publicKey:'sb_publishable_fixture_key_not_real',dashboardUrl:'https://supabase.com/dashboard'}
const base={config,organizations:[],members:[],invitations:[],runners:[],projects:[],tasks:[],jobs:[],events:[],localProjects:[],bindings:[],syncing:false}
let state=base,window,stage='starting'
const requests=[],errors=[]
const prefix=process.env.CONSTELLA_TEAM_SCREENSHOT
app.whenReady().then(async()=>{
  const {tsImport}=require('tsx/esm/api')
  const {channels:c}=await tsImport(join(root,'src/shared/ipc.ts'),__filename)
  for(const channel of Object.values(c)) {
    if(channel.endsWith(':changed') || channel.endsWith(':updated')) continue
    ipcMain.handle(channel,async(_event,input)=>{
      let value
      if(channel===c.teamGet) value=state
      else if(channel===c.teamCommand){requests.push(input);value=input.commandId}
      else if(channel===c.workspaceSnapshot) value={revision:1,projects:[],tasks:[],workflows:[]}
      else if(channel===c.state) value={session:{id:randomUUID(),workspace:'/fixture',createdAt:new Date().toISOString(),runs:[]}}
      else if(channel===c.diagnostics) value={transport:'Native CLI terminal',cliVersion:'Fixture',runtimePath:'',auth:{status:'unknown',detail:'Fixture'},models:[],providers:[],checkedAt:new Date().toISOString()}
      else if(channel===c.nodeSessions || channel===c.terminalList) value=[]
      return {ok:true,value}
    })
  }
  window=new BrowserWindow({width:1440,height:800,show:false,webPreferences:{preload:join(root,'out/preload/index.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}})
  window.webContents.on('console-message',(_event,details)=>{if(details.level==='error') errors.push(details.message)})
  await window.loadFile(join(root,'out/renderer/index.html'),{hash:'/team'})
  await window.webContents.executeJavaScript(`(() => { const style=document.createElement('style');style.textContent='*,*::before,*::after{animation:none!important;transition:none!important;scroll-behavior:auto!important}';document.head.append(style) })()`)
  async function waitFor(code){let last;for(let i=0;i<100;i++){try{if(await window.webContents.executeJavaScript(code))return}catch(error){last=error}await new Promise(r=>setTimeout(r,25))}throw new Error(`UI condition failed: ${code}; ${last ?? ''}`)}
  async function field(label,value){stage='field '+label;await window.webContents.executeJavaScript(`(() => {const label=Array.from(document.querySelectorAll('.team-task-detail label')).find(l=>l.textContent.startsWith(${JSON.stringify(label)}));const el=label.querySelector('input,textarea,select');const proto=el.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:el.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event(el.tagName==='SELECT'?'change':'input',{bubbles:true}));})()`)}
  async function clickButton(text){stage='button '+text;await window.webContents.executeJavaScript(`Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===${JSON.stringify(text)}).click()`)}
  async function captureSection(name,selector){
    if(!prefix)return
    for(const [viewport,width,height] of [['desktop',1440,800],['narrow',1000,740]]){
      window.setContentSize(width,height)
      await window.webContents.executeJavaScript(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'start'});new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))`)
      writeFileSync(`${prefix}.${name}.${viewport}.png`,(await window.webContents.capturePage()).toPNG())
    }
  }
  await waitFor(`document.body.textContent.includes('Sign in to collaborate')`)
  await capture(window,prefix,'login')
  const graph={viewport:{x:0,y:0,zoom:1},nodes:[
    {id:start,type:'start',position:{x:0,y:100},data:{title:'Start'}},
    {id:agent,type:'agent',position:{x:270,y:100},data:{title:'Implement export',prompt:'Add CSV export',acceptanceCriteria:'CSV contains all rows',profileId:null,skillIds:[],acceptance:'manual'}},
    {id:review,type:'review',position:{x:540,y:100},data:{title:'Review export',instructions:'Check CSV contents and test evidence.'}},
    {id:end,type:'end',position:{x:810,y:100},data:{title:'End'}},
  ],edges:[[start,agent],[agent,review],[review,end]].map(([source,target])=>({id:randomUUID(),source,target}))}
  const workflow={projectId:project,taskId:task,revision:4,graphRevision:1,phase:'waiting',nodes:{[start]:{id:start,type:'start',title:'Start',signature:'fixture',status:'completed'},[agent]:{id:agent,type:'agent',title:'Implement export',signature:'fixture',status:'completed',runId:randomUUID()},[review]:{id:review,type:'review',title:'Review export',signature:'fixture',status:'waiting-review'},[end]:{id:end,type:'end',title:'End',signature:'fixture',status:'pending'}},updatedAt:new Date().toISOString(),summary:{projectId:project,taskId:task,phase:'waiting',started:true,accepted:1,total:3,blockers:[]},evidence:{}}
  workflow.evidence[review]=[{nodeId:agent,title:'Implement export',runId:workflow.nodes[agent].runId,status:'completed',summary:'CSV export implemented and checks passed.'}]
  state={...base,user:{id:user,email:'owner@example.test'},organizations:[{id:org,name:'Example product team',owner_user_id:user}],members:[{organization_id:org,user_id:user,email:'owner@example.test',role:'admin'}],runners:[{id:runner,organization_id:org,owner_user_id:user,name:'Build workstation',enabled:true,last_seen_at:new Date().toISOString()}],projects:[{id:project,organization_id:org,name:'Customer portal',repository_url:'https://example.test/repository',target_branch:'faiaz',runner_id:runner,revision:1,snapshot:{},lease_expires_at:null,last_synced_at:new Date().toISOString()}],tasks:[{id:task,project_id:project,organization_id:org,local_id:task,title:'Add CSV export',description:'Allow the team to export all customer rows.',acceptance_criteria:'The CSV contains headers and all selected rows.',dependency_ids:[],required_files:[],revision:1,status:'doing',graph,workflow,result:{summary:'Implemented export and checks passed.',checks:'3 checks passed.',files:['src/export.ts']},created_by:user,updated_at:new Date().toISOString()}]}
  state.lastRefreshedAt=new Date().toISOString()
  state.tasks.push({...state.tasks[0],id:randomUUID(),title:'Document export'})
  window.webContents.send(c.teamChanged,state)
  await waitFor(`document.body.textContent.includes('Add CSV export')`)
  await window.webContents.executeJavaScript(`Array.from(document.querySelectorAll('button')).find(b=>b.textContent.includes('Start / resume workflow')).click()`)
  await waitFor(`document.body.textContent.includes('Start requested')`)
  assert.equal(requests[0].action,'workflow.start')
  assert.equal(requests[0].projectId,project)
  assert.equal(requests[0].payload.taskId,task)
  await capture(window,prefix,'workspace')
  await field('Selected workflow step',agent)
  await waitFor(`document.body.textContent.includes('Agent prompt')`)
  await field('Agent prompt','Retained graph draft')
  await waitFor(`Array.from(document.querySelectorAll('button')).find(b=>b.textContent.includes('Start / resume workflow')).disabled`)
  async function selectTask(title){await window.webContents.executeJavaScript(`Array.from(document.querySelectorAll('.team-task-list>button')).find(b=>b.querySelector('strong').textContent===${JSON.stringify(title)}).click()`);await waitFor(`document.querySelector('.team-task-heading h2').textContent===${JSON.stringify(title)}`);await window.webContents.executeJavaScript('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')}
  await selectTask('Document export');await selectTask('Add CSV export')
  assert.equal(await window.webContents.executeJavaScript(`Array.from(document.querySelectorAll('.team-node-editor textarea'))[0].value`),'Retained graph draft')
  await clickButton('Reload saved graph')
  await waitFor(`!Array.from(document.querySelectorAll('button')).find(b=>b.textContent.includes('Start / resume workflow')).disabled`)
  await window.webContents.executeJavaScript(`Array.from(document.querySelectorAll('.team-task-detail details')).find(d=>d.querySelector('summary')?.textContent==='Edit task and responsibility').open=true`)
  assert.equal(await window.webContents.executeJavaScript(`document.querySelectorAll('.team-task-editor').length`),1);await field('Title','Retained task draft')
  await waitFor(`Array.from(document.querySelectorAll('button')).find(b=>b.textContent.includes('Start / resume workflow')).disabled`)
  await selectTask('Document export');await selectTask('Add CSV export')
  assert.equal(await window.webContents.executeJavaScript(`Array.from(document.querySelectorAll('.team-task-detail label')).find(l=>l.textContent.startsWith('Title')).querySelector('input').value`),'Retained task draft')
  await clickButton('Reload latest values')
  await window.webContents.executeJavaScript(`Array.from(document.querySelectorAll('.team-task-detail details')).find(d=>d.querySelector('summary')?.textContent==='Edit task and responsibility').open=false`)
  await field('Selected workflow step',review)
  await waitFor(`document.body.textContent.includes('Agent to revise')`)
  await field('Review note','Please add a test for empty customer lists.')
  await field('Agent to revise',agent)
  await waitFor(`!Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='Request changes').disabled`)
  await clickButton('Request changes')
  await waitFor(`document.body.textContent.includes('Request saved.')`)
  assert.equal(requests[1].action,'workflow.review')
  assert.equal(requests[1].payload.targetNodeId,agent)
  await captureSection('workflow','.team-workflow')
  await captureSection('review','.team-node-editor')
  state={...state,members:[{organization_id:org,user_id:user,email:'owner@example.test',role:'viewer'}]}
  window.webContents.send(c.teamChanged,state)
  await waitFor(`Array.from(document.querySelectorAll('button')).find(b=>b.textContent.includes('Start / resume workflow'))?.disabled`)
  assert.equal(requests.length,2)
  for(const [width,height] of [[1440,800],[1000,740]]){
    window.setContentSize(width,height)
    await window.webContents.executeJavaScript('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
    assert.equal(await window.webContents.executeJavaScript('document.documentElement.scrollWidth > innerWidth'),false,'Team page overflows the viewport')
  }
  // Distributed mode: a Member connects their own checkout and explicitly runs only the selected node.
  const distributedWorkflow=structuredClone(workflow)
  distributedWorkflow.nodes[agent].status='ready';distributedWorkflow.nodes[review].status='pending';distributedWorkflow.nodes[end].status='pending'
  const localProject=randomUUID(),senior=randomUUID(),backendUser=randomUUID(),seniorRunner=randomUUID(),backendRunner=randomUUID(),backendNode=randomUUID(),testNode=randomUUID()
  const distributedGraph=structuredClone(graph)
  distributedGraph.nodes.splice(2,0,{id:backendNode,type:'agent',position:{x:270,y:300},data:{title:'Backend export endpoint',prompt:'Implement the export endpoint',acceptanceCriteria:'All rows returned',profileId:null,skillIds:[],acceptance:'manual'}},{id:testNode,type:'agent',position:{x:540,y:200},data:{title:'Check combined export',prompt:'Test frontend and backend together',acceptanceCriteria:'Export works end to end',profileId:null,skillIds:[],acceptance:'manual'}})
  distributedGraph.nodes.find(n=>n.id===review).position={x:810,y:200};distributedGraph.nodes.find(n=>n.id===end).position={x:1080,y:200}
  distributedGraph.edges=[[start,agent],[start,backendNode],[agent,testNode],[backendNode,testNode],[testNode,review],[review,end]].map(([source,target])=>({id:randomUUID(),source,target}))
  distributedWorkflow.nodes[backendNode]={id:backendNode,type:'agent',title:'Backend export endpoint',signature:'fixture',status:'ready'}
  distributedWorkflow.nodes[testNode]={id:testNode,type:'agent',title:'Check combined export',signature:'fixture',status:'pending'}
  distributedWorkflow.evidence={};distributedWorkflow.summary={...distributedWorkflow.summary,accepted:0,total:5}

  state={...state,organizations:state.organizations.map(o=>({...o,owner_user_id:senior})),members:[{organization_id:org,user_id:user,email:'owner@example.test',role:'member'},{organization_id:org,user_id:senior,email:'senior@example.test',role:'admin'},{organization_id:org,user_id:backendUser,email:'backend@example.test',role:'member'}],runners:[...state.runners,{id:seniorRunner,organization_id:org,owner_user_id:senior,name:'Senior workstation',enabled:true,last_seen_at:new Date().toISOString()},{id:backendRunner,organization_id:org,owner_user_id:backendUser,name:'Backend laptop',enabled:true,last_seen_at:new Date().toISOString()}],projects:state.projects.map(p=>({...p,execution_mode:'distributed'})),localProjects:[{id:localProject,name:'My website clone'}],devices:[{project_id:project,runner_id:seniorRunner,organization_id:org},{project_id:project,runner_id:backendRunner,organization_id:org}],bindings:[],localRuns:[],attempts:[],tasks:state.tasks.map(t=>({...t,graph:distributedGraph,graph_version:1,workflow:distributedWorkflow}))}
  window.webContents.send(c.teamChanged,state)
  await waitFor(`document.body.textContent.includes('Work from your computer')`)
  await captureSection('connect','.team-distributed-connection')
  await clickButton('Connect this checkout')
  await waitFor(`document.body.textContent.includes('Shared request applied.')`)
  assert.equal(requests[2].action,'project.connect');assert.equal(requests[2].payload.localProjectId,localProject)
  state={...state,bindings:[{projectId:project,localProjectId:localProject,enabled:true,runnerId:runner}],devices:[...state.devices,{project_id:project,runner_id:runner,organization_id:org}]}
  window.webContents.send(c.teamChanged,state)
  await field('Selected workflow step',agent)
  await waitFor(`document.body.textContent.includes('How to work')`)
  await field('How to work','manual')
  await waitFor(`!Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='Open a manual work session').disabled`)
  await capture(window,prefix,'distributed')
  await clickButton('Open a manual work session')
  await waitFor(`document.body.textContent.includes('Shared request applied.')`)
  assert.equal(requests[3].action,'node.start');assert.equal(requests[3].payload.nodeId,agent);assert.equal(requests[3].payload.mode,'manual');assert.equal(requests[3].payload.expectedGraphRevision,1)
  const attempt=randomUUID()
  state={...state,attempts:[{id:attempt,project_id:project,task_id:task,node_id:agent,owner_id:user,runner_id:runner,graph_version:1,input_revision:1,mode:'manual',state:'running',base_commit:'a'.repeat(40),lease_expires_at:new Date(Date.now()+45000).toISOString(),created_at:new Date().toISOString()}],localRuns:[{id:attempt,projectId:project,taskId:task,nodeId:agent,title:'Implement export',path:'/my-computer/isolated-node-workspace',mode:'manual',state:'running'}],tasks:state.tasks.map(t=>({...t,workflow:{...distributedWorkflow,phase:'running',nodes:{...distributedWorkflow.nodes,[agent]:{...distributedWorkflow.nodes[agent],status:'running',runId:attempt}}}}))}
  window.webContents.send(c.teamChanged,state)
  await waitFor(`!Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='Finish step & run checks').disabled`)
  await captureSection('local-work','.team-local-node')
  state={...state,attempts:state.attempts.map(a=>({...a,owner_id:randomUUID()})),localRuns:[]}
  window.webContents.send(c.teamChanged,state)
  await waitFor(`!Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='Stop my attempt')`)
  state={...state,members:[{organization_id:org,user_id:user,email:'owner@example.test',role:'viewer'}],attempts:[],tasks:state.tasks.map(t=>({...t,workflow:distributedWorkflow}))}
  window.webContents.send(c.teamChanged,state)
  await waitFor(`Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='Open a manual work session').disabled`)
  assert.equal(requests.length,4)
  const completed=structuredClone(distributedWorkflow)
  completed.phase='completed';completed.revision=9;for(const node of Object.values(completed.nodes))node.status='completed'
  state={...state,members:[{organization_id:org,user_id:user,email:'owner@example.test',role:'admin'}],localTaskIds:[task],tasks:state.tasks.map(t=>({...t,workflow:completed}))}
  window.webContents.send(c.teamChanged,state)
  await waitFor(`Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='Verify changes already merged in Git')`)
  await captureSection('merge-ready','.team-task-heading')
  await clickButton('Verify changes already merged in Git')
  await waitFor(`document.body.textContent.includes('No Git push was performed.')`)
  assert.equal(requests[4].action,'workflow.verify');assert.equal(requests[4].payload.expectedRevision,9)
  assert.equal(requests.length,5)
  state={...state,tasks:state.tasks.map(t=>({...t,node_results:{[agent]:{runId:attempt,status:'completed',summary:'CSV frontend accepted.',checks:'Export check passed.',commit:'b'.repeat(40),files:['src/export.ts'],diffs:[{path:'src/export.ts',original:'export const enabled=false',modified:'export const enabled=true',binary:false}]}}}))}
  window.webContents.send(c.teamChanged,state)
  await waitFor(`document.body.textContent.includes('Use Inspect full result in my IDE on this node for the complete contribution.')`)
  await captureSection('distributed-evidence','.team-node-editor>details')

  assert.deepEqual(errors,[])
  if(prefix){mkdirSync(resolve(prefix,'..'),{recursive:true});writeFileSync(prefix+'.checks.json',JSON.stringify({requests,errors,viewports:[1440,1000],synthetic:true},null,2))}
  console.log('Team UI checks passed: distributed checkout connection, local-only node execution, attempt ownership, Member/Viewer controls; sign-in, shared workflow, draft retention/start guards, native step selection, explicit review target, scoped requests, viewer controls, desktop widths.')
  window.destroy();rmSync(data,{recursive:true,force:true});app.exit(0)
}).catch(async error=>{console.error('Stage:',stage,'Renderer errors:',errors,error);if(window)console.error(await window.webContents.executeJavaScript('document.body.textContent.slice(-2500)').catch(()=>''));window?.destroy();rmSync(data,{recursive:true,force:true});app.exit(1)})
