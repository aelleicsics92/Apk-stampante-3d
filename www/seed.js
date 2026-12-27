'use strict';
// Nessun dato nell'APK: magazzino e stampe vivono solo nel database cloud.
const DEF_SETTINGS = {
  kwh: 835, bolletta: 339, watt: 150, usuraOra: 0.25,
  fallimento: 10, ricarico: 2.5, costoKg: 18, soglia: 250, purge: 10, manoOra: 10, sogliaNuove: 0, sogliaGr: 0, sogliaMin: 0,
  ap1: '10:00', ch1: '18:00', ap2: '', ch2: '', giorni: [1, 2, 3, 4, 5, 6], wip: 4,
};
function seedState() {
  return { filaments: [], prints: [], settings: { ...DEF_SETTINGS, u: 1 }, meta: { dirty: {}, photoDirty: {}, pushedAll: 0 } };
}
