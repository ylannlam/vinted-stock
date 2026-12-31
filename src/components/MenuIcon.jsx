// Dessins du menu, au trait, sur une grille de 24.
const paths={
  home:'M4 11 12 4l8 7v9h-5v-6H9v6H4z',
  bag:'M5 8h14l1 12H4zM9 8a3 3 0 0 1 6 0',
  box:'M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8',
  message:'M4 5h16v11H11l-5 4v-4H4z',
  shelf:'M4 4v16M20 4v16M4 9h16M4 16h16M8 9V5h4v4M13 16v-4h4v4',
  book:'M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h11',
  tag:'M4 4h8l8 8-8 8-8-8zM8.5 8.5h.01',
  star:'M12 4l2.4 5 5.6.7-4.1 3.9 1 5.4-4.9-2.7-4.9 2.7 1-5.4L4 9.7 9.6 9z',
  user:'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8M4 20c1-4 4-5 8-5s7 1 8 5',
  euro:'M18 6a7 7 0 1 0 0 12M4 10h9M4 14h9',
  history:'M4 12a8 8 0 1 0 3-6.2M4 4v4h4M12 8v4l3 2',
  tool:'M14 6a4 4 0 0 0 5 5l-9 9-4-4 9-9M6 16l2 2',
  more:'M5 12h.01M12 12h.01M19 12h.01',
  out:'M10 4H5v16h5M14 8l4 4-4 4M18 12H9',
  find:'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14M20 20l-4-4',
  send:'M4 12 20 4l-5 16-4-6z',
  close:'M6 6l12 12M18 6 6 18',
}
export default function MenuIcon({name}){
  return <svg className="menu-icon" viewBox="0 0 24 24" aria-hidden="true"><path d={paths[name]}/></svg>
}
