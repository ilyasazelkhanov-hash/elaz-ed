export function practiceReaderRevision(body:string):string {
 let first=2166136261,second=5381
 for(let i=0;i<body.length;i++) {
  first=Math.imul(first^body.charCodeAt(i),16777619)
  second=Math.imul(second,33)^body.charCodeAt(i)
 }
 return `reading-v1:${body.length}:${first>>>0}:${second>>>0}`
}
