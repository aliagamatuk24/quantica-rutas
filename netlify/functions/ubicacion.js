// Guarda y lee la UBICACION EN VIVO de cada manager (mientras tiene la app abierta
// trabajando su ruta) y un "recorrido" (los ultimos puntos por donde paso hoy).
//
// A PROPOSITO usa un Blob store COMPLETAMENTE SEPARADO del de data.js (estado
// principal de managers/clientes). La ubicacion en vivo se guarda muy seguido
// (cada 15-20 segundos por cada manager activo); si se guardara en el mismo
// documento grande que managers/clientes, cada uno de esos guardados chocaria
// (409, "alguien mas guardo primero") con cualquier otra persona marcando una
// visita o un administrador editando algo al mismo tiempo, y habria que
// reintentar todo el documento completo solo por un punto de GPS. Al separarlo,
// la ubicacion en vivo nunca puede interferir con los datos reales de clientes.
//
// GET  /api/ubicacion?managerId=XXX -> { actual: {lat,lng,ts} | null, recorrido: [{lat,lng,ts}, ...] }
// POST /api/ubicacion { managerId, lat, lng } -> guarda el punto actual y lo agrega al recorrido de hoy
import { getStore } from '@netlify/blobs';

const TOPE_PUNTOS_RECORRIDO = 300; // no crece para siempre: alcanza de sobra para un dia de trabajo

function hoyISO() {
    return new Date().toISOString().slice(0, 10); // "YYYY-MM-DD" en hora del servidor
}

export default async (req) => {
    try {
        const store = getStore('quantica-rutas-ubicacion', { consistency: 'strong' });
        const url = new URL(req.url);

        if (req.method === 'GET') {
            const managerId = url.searchParams.get('managerId');
            if (!managerId) {
                return new Response(JSON.stringify({ error: 'Falta managerId' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
            }
            const actual = await store.get(`actual-${managerId}`, { type: 'json' });
            const recorridoGuardado = await store.get(`recorrido-${managerId}`, { type: 'json' });
            const recorrido = (recorridoGuardado && recorridoGuardado.dia === hoyISO()) ? recorridoGuardado.puntos : [];
            return new Response(JSON.stringify({ actual: actual || null, recorrido }), {
                headers: { 'Content-Type': 'application/json' }
            });
        }

        if (req.method === 'POST') {
            const body = await req.json();
            const { managerId, lat, lng } = body || {};
            if (!managerId || typeof lat !== 'number' || typeof lng !== 'number') {
                return new Response(JSON.stringify({ error: 'Datos incompletos' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
            }
            const punto = { lat, lng, ts: new Date().toISOString() };

            await store.setJSON(`actual-${managerId}`, punto);

            const recorridoGuardado = await store.get(`recorrido-${managerId}`, { type: 'json' });
            const dia = hoyISO();
            let puntos = (recorridoGuardado && recorridoGuardado.dia === dia) ? recorridoGuardado.puntos : [];
            puntos.push(punto);
            if (puntos.length > TOPE_PUNTOS_RECORRIDO) puntos = puntos.slice(puntos.length - TOPE_PUNTOS_RECORRIDO);
            await store.setJSON(`recorrido-${managerId}`, { dia, puntos });

            return new Response(JSON.stringify({ ok: true }), { headers: { 'Content-Type': 'application/json' } });
        }

        return new Response('Metodo no permitido', { status: 405 });
    } catch (err) {
        return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: { 'Content-Type': 'application/json' } });
    }
};

export const config = { path: '/api/ubicacion' };
