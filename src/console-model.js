import {
  BoxGeometry, CylinderGeometry, Group, Mesh, MeshStandardMaterial
} from 'three';

export function createConsole() {
  const consoleBody = new Group();
  const material = color => new MeshStandardMaterial({color,roughness:.38,metalness:.18});
  const shell = material(0x5c749c);
  const edge = material(0x394b68);
  const face = material(0x202b3c);
  const bezel = material(0x101b27);
  const button = material(0x78889d);
  const screen = material(0x17263d);
  const make = (parent,geometry,mat,x,y,z,name) => {
    const mesh = new Mesh(geometry,mat);
    mesh.position.set(x,y,z);
    if (name) mesh.name = name;
    parent.add(mesh);
    return mesh;
  };
  const box = (parent,w,h,d,mat,x,y,z,name) => make(parent,new BoxGeometry(w,h,d),mat,x,y,z,name);
  const round = (parent,r,h,mat,x,y,z) => make(parent,new CylinderGeometry(r,r,h,20),mat,x,y,z);
  box(consoleBody,3.68,.20,2.08,shell,0,-.39,.45);
  box(consoleBody,3.63,.09,2.03,edge,0,-.27,.45);
  box(consoleBody,3.52,.04,1.90,face,0,-.216,.45);
  box(consoleBody,1.94,.045,1.45,bezel,0,-.185,.51);
  box(consoleBody,1.65,.026,1.22,screen,0,-.158,.51);
  round(consoleBody,.23,.07,button,-1.35,-.155,.10);
  box(consoleBody,.12,.06,.43,button,-1.37,-.156,.91);
  box(consoleBody,.43,.06,.12,button,-1.37,-.155,.91);
  [[1.35,.16,0x83a8e1],[1.59,.40,0xe78e87],[1.35,.64,0x9fbf9c],[1.11,.40,0xd5be81]].forEach(([x,z,tint]) =>
    round(consoleBody,.096,.064,material(tint),x,-.151,z));
  round(consoleBody,.075,.06,button,1.59,-.159,.02);
  for (const x of [1.12,1.51]) box(consoleBody,.21,.03,.07,button,x,-.171,1.08);
  for (const x of [-1.40,1.40]) {
    const hinge = round(consoleBody,.15,.61,edge,x,-.20,-.56);
    hinge.rotation.z = Math.PI / 2;
  }
  const lid = new Group();
  lid.position.set(0,-.13,-.56);
  lid.rotation.x = -.30;
  consoleBody.add(lid);
  box(lid,3.69,1.94,.18,shell,0,.98,-.055);
  box(lid,3.59,1.83,.05,face,0,.98,.064);
  box(lid,2.91,1.57,.04,bezel,0,1.00,.102);
  box(lid,2.68,1.34,.035,screen,0,1.00,.129,'QheadDisplay');
  box(lid,.10,.06,.028,bezel,0,1.82,.1);
  for (const x of [-1.60,1.60]) for (const y of [.74,.90,1.06,1.22]) {
    const dot = round(lid,.025,.028,bezel,x,y,.109);
    dot.rotation.x = Math.PI/2;
  }
  return consoleBody;
}
