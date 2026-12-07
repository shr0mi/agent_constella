import { useState, type FormEvent } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Users } from 'lucide-react'

type Credentials={email:string;password:string}
export function TeamAuth({configured,busy,signIn,signUp}:{configured:boolean;busy:boolean;signIn:(input:Credentials)=>Promise<void>;signUp:(input:Credentials)=>Promise<{message:string}>}) {
  const signup=useLocation().pathname==='/team/signup'
  const [email,setEmail]=useState(''),[password,setPassword]=useState(''),[confirmation,setConfirmation]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState(''),[submitting,setSubmitting]=useState(false)
  const pending=busy || submitting
  async function submit(event:FormEvent) {
    event.preventDefault();setError('');setNotice('')
    if(signup && password!==confirmation){setError('The passwords do not match. Enter the same password in both fields.');return}
    setSubmitting(true)
    try {
      if(signup){const result=await signUp({email,password});setNotice(result.message)}
      else await signIn({email,password})
      setPassword('');setConfirmation('')
    }catch(reason){setError(reason instanceof Error?reason.message:String(reason))}
    finally{setSubmitting(false)}
  }
  return <section className="team-auth" aria-labelledby="team-auth-title">
    <Users size={30}/>
    <h2 id="team-auth-title">{signup?'Create your AgentConstella account':'Sign in to collaborate'}</h2>
    <p>{signup?'Create an account to join your team, receive node assignments, and share progress.':'Use your AgentConstella app account to open your team workspace.'}</p>
    <nav className="team-auth-nav" aria-label="Account access"><Link to="/team/signin" aria-current={!signup?'page':undefined}>Sign in</Link><Link to="/team/signup" aria-current={signup?'page':undefined}>Create account</Link></nav>
    {error && <p className="team-feedback error" role="alert">{error}</p>}
    {notice && <div className="team-feedback" role="status"><p>{notice}</p><Link className="button secondary" to="/team/signin">Go to sign in</Link></div>}
    {!configured && <p className="team-blocker">Save the Supabase connection above before continuing.</p>}
    <form className="team-form" onSubmit={event=>void submit(event)}>
      <label htmlFor="team-auth-email">Email<input id="team-auth-email" type="email" autoComplete="email" value={email} required disabled={pending} onChange={e=>setEmail(e.target.value)}/></label>
      <label htmlFor="team-auth-password">Password<input id="team-auth-password" type="password" autoComplete={signup?'new-password':'current-password'} minLength={8} value={password} required disabled={pending} onChange={e=>setPassword(e.target.value)}/></label>
      {signup && <><p className="team-auth-hint">Use at least 8 characters. Your Admin sets your team permissions after you join.</p><label htmlFor="team-auth-confirm">Confirm password<input id="team-auth-confirm" type="password" autoComplete="new-password" minLength={8} value={confirmation} required disabled={pending} onChange={e=>setConfirmation(e.target.value)}/></label></>}
      <button className="button primary" disabled={pending || !configured}>{pending?(signup?'Creating account…':'Signing in…'):(signup?'Create account':'Sign in')}</button>
    </form>

    <p className="team-auth-hint">This account is separate from your Supabase dashboard and Codex or Claude login.</p>
  </section>
}
