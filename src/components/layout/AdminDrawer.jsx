import React, { useEffect } from 'react'
import { NavLink } from 'react-router-dom'
import { X, Settings } from 'lucide-react'

/* The administration menu: a panel that slides in from the right edge, opened
   from the gear after the user's name in the header.

   Administration and Super Admin used to sit at the foot of the left menu,
   among the pages the office uses all day. They are set-up and control work,
   opened now and then — so they live apart, one click from the user's name,
   and the left menu holds the daily work only. The groups and who may see
   each item come from Sidebar.jsx (adminNavGroups, filterNavGroups): one list,
   so the panel and the role rules cannot drift apart. */
export default function AdminDrawer({ open, onClose, groups = [] }) {
  useEffect(() => {
    if (!open) return undefined
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  return (
    <>
      {/* Mounted always, so it can slide out as well as in. Both start below the
          50px header: the gear that opened the panel stays in view and closes it. */}
      <div onClick={onClose} aria-hidden="true"
        className={`fixed inset-x-0 bottom-0 top-[50px] z-[60] bg-black/40 transition-opacity duration-200 ${open ? 'opacity-100' : 'opacity-0 pointer-events-none'}`} />
      <aside role="dialog" aria-label="Administration menu" aria-hidden={!open}
        className={`fixed top-[50px] right-0 bottom-0 z-[61] w-72 max-w-[85vw] bg-surface-card border-l border-surface-border shadow-2xl shadow-black/50
                    flex flex-col transition-transform duration-200 ease-out ${open ? 'translate-x-0' : 'translate-x-full'}`}>
        <div className="flex items-center gap-2 px-4 h-12 border-b border-surface-border flex-shrink-0">
          <Settings className="w-4 h-4 text-brand-400" />
          <span className="text-sm font-semibold text-slate-100">Administration</span>
          <button type="button" onClick={onClose} title="Close" aria-label="Close the administration menu"
            className="ml-auto btn-ghost p-1.5 text-slate-400 hover:text-slate-100">
            <X className="w-4 h-4" />
          </button>
        </div>
        <nav className="flex-1 overflow-y-auto p-3 space-y-4">
          {groups.map(g => (
            <div key={g.key}>
              <p className={`px-2 mb-1.5 text-[10px] font-semibold uppercase tracking-wider flex items-center gap-1.5 ${
                g.tone === 'danger' ? 'text-red-400/80' : 'text-slate-500'}`}>
                <g.icon className="w-3 h-3" /> {g.label}
              </p>
              <div className="space-y-0.5">
                {g.items.map(({ to, icon: Icon, label }) => (
                  <NavLink key={to} to={to} onClick={onClose}
                    className={({ isActive }) => `flex items-center gap-3 rounded-lg px-3 py-2 text-sm border transition-colors ${isActive
                      ? 'bg-brand-600/20 text-brand-400 border-brand-600/30'
                      : 'text-slate-400 hover:text-slate-100 hover:bg-surface-hover border-transparent'}`}>
                    <Icon className="w-4 h-4 flex-shrink-0" />
                    <span>{label}</span>
                  </NavLink>
                ))}
              </div>
            </div>
          ))}
        </nav>
      </aside>
    </>
  )
}
