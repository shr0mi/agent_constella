import { Link, useLocation } from 'react-router-dom'
import { UserRound } from 'lucide-react'
import { useGraphTeam } from './GraphTeamAssignment'

export function AccountIndicator() {
  const { pathname } = useLocation()
  const projectId = /^\/projects\/([^/]+)/.exec(pathname)?.[1] ?? ''
  const { state, project, loading, error } = useGraphTeam(projectId, '')
  const user = state?.user
  const memberships = state?.members.filter(m => m.user_id === user?.id) ?? []
  const member = memberships.find(m => m.organization_id === project?.organization_id)
    ?? memberships.find(m => m.username)
  const name = member?.username || user?.email
  const label = loading ? 'Checking account…' : error ? 'Account unavailable' : user ? `Signed in: ${name}` : 'Not signed in'
  const detail = user ? `Signed in as ${name}${member?.username ? ` (${user.email})` : ''}. Open team account.` : error || 'Sign in to your team account.'

  return <Link className="topbar-account" to={user ? '/team' : '/team/signin'} title={detail} aria-label={detail}>
    <UserRound size={14} aria-hidden="true" />
    <span aria-live="polite">{label}</span>
  </Link>
}
