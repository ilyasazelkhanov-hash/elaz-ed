interface JsonStorage { getItem(key:string):string|null; setItem(key:string,value:string):void }

/** Immutable snapshots are reused between requests. Mutations commit only after durable storage succeeds. */
export function createAcademySnapshotStorage<T>(storage:JsonStorage,key:string){
 let loaded=false,snapshot:T|undefined
 return {
  load(){
   if(!loaded){try{snapshot=JSON.parse(storage.getItem(key)||'null')??undefined}catch{snapshot=undefined}loaded=true}
   return snapshot
  },
  save(value:T){storage.setItem(key,JSON.stringify(value));snapshot=value;loaded=true},
  invalidate(){loaded=false;snapshot=undefined},
 }
}

/** Refresh the public sample curriculum while preserving device-local learner history. */
export function createAcademySampleStorage<T extends object>(
  storage: JsonStorage, key: string, seed: T & { sample_revision: number },
) {
  const snapshot = createAcademySnapshotStorage<T & { sample_revision: number }>(storage, key)
  return {
    ...snapshot,
    load() {
      const stored = snapshot.load()
      if (!stored || stored.sample_revision === seed.sample_revision) return stored
      return { ...stored, ...seed }
    },
  }
}
