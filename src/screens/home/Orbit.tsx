import { useId } from 'react'

// A projected coil. The paths stay static while the compositor moves the whole drawing.
const turns = Array.from({length: 68}, (_, i) => {
 const t = (i / 68) * Math.PI * 2
 return {
  x: 108 + 60 * Math.cos(t), y: 108 + 46 * Math.sin(t),
  angle: i * 360 / 68 + 45 * Math.sin(t * 2),
  radius: 12 + 10 * (1 + Math.cos(t * 3)),
 }
})
export function Orbit() {
 const id = useId()
 return <svg className="next-orbit" viewBox="0 0 216 216" aria-hidden="true" fill="none">
  <defs><linearGradient id={id} x1="0%" y1="0%" x2="100%" y2="100%">
   <stop stopColor="#b9fffc"/><stop offset=".32" stopColor="#f5efff"/><stop offset=".65" stopColor="#bf89ff"/><stop offset="1" stopColor="#6c54ff"/>
  </linearGradient></defs>
  <g stroke={`url(#${id})`} strokeWidth="1.45">
   {turns.map(({x,y,angle,radius}, i) => <ellipse key={i} rx={radius} ry="46" transform={`translate(${x} ${y}) rotate(${angle})`}/>)}
  </g>
 </svg>
}
