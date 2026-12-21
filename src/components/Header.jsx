import Logo from './Logo'
import MenuIcon from './MenuIcon'

// Barre du haut : seule barre de l'espace employé, et barre du téléphone pour les autres.
// Sur ordinateur, le menu de gauche (CategoryTabs) la remplace.
export default function Header({onLogout,profile}){
  return <header className="app-top">
    <Logo size={28}/><strong>Stock Vinted</strong>
    <span className="app-top-end">{profile?.pseudo&&<span className="app-top-name">{profile.pseudo}</span>}
      {onLogout&&<button type="button" onClick={onLogout}><MenuIcon name="out"/><span>Déconnexion</span></button>}</span>
  </header>
}
