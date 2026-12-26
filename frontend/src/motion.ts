// Follows the settings of the computer or phone, until someone chooses here.
const system = matchMedia('(prefers-reduced-motion: reduce)')
const saved = () => localStorage.getItem('motion')

/** Whether the page must not move. */
export const isStill = () => (saved() ? saved() === 'off' : system.matches)

function apply() {
  document.documentElement.toggleAttribute('data-still', isStill())
  dispatchEvent(new Event('motion'))
}
export function setMotion(on: boolean) {
  localStorage.setItem('motion', on ? 'on' : 'off')
  apply()
}
system.addEventListener('change', apply)
apply()
