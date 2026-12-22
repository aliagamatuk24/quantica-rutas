// ============================================================
// QUÁNTICA RUTAS — Fase 1
// ============================================================

const CLAVE_ADMIN = "quantica2026"; // Cámbiala luego desde el código si quieres otra clave
const API = "/api/data";
const PAIS_GEOCODIFICACION = "us"; // Restringe la busqueda de direcciones a Estados Unidos
const API_UBICACION = "/api/ubicacion";
const RADIO_VISITA_METROS = 100; // que tan cerca hay que estar de un cliente para poder marcar su visita
const INTERVALO_ENVIO_UBICACION_MS = 15000; // cada cuanto mandamos un punto de GPS mientras el manager trabaja su ruta
const UMBRAL_PARADA_MINUTOS = 5; // a partir de cuantos minutos quietos en un mismo lugar contamos "una parada"
const RADIO_CLUSTER_PARADA_METROS = 45; // que tan lejos se puede mover el GPS (margen de error) y seguir contando como "la misma parada"

let estado = { managers: [], clientes: [] };
let managerActivoId = null;   // manager que está usando la app ahora mismo
let indiceClienteActual = 0;  // posición dentro de la ruta ordenada del manager
let rutaOrdenada = [];        // lista de clientes del manager, ya en orden de visita
let mapaLeaflet = null;
let managerReporteId = null; // manager que se esta viendo en la pantalla "Mi reporte"
let origenReporte = 'saludo'; // de donde se abrio el reporte: 'saludo' o 'admin'

// Managers que tienen ahora mismo una operacion de guardado en curso (borrar cartera,
// cargar cartera nueva o eliminar el manager). Mientras un manager esta aqui, se le
// deshabilitan esos botones en pantalla para que no se puedan lanzar dos operaciones
// al mismo tiempo sobre el mismo manager (eso es lo que causaba que una cartera borrada
// "resucitara" al cargar una lista nueva justo despues).
let managersBloqueados = new Set();

function refrescarPantallasManagers() {
    if (document.getElementById('pantallaAdmin').classList.contains('activa')) renderPanelAdmin();
    if (oficinaActivaId && document.getElementById('pantallaEquipo').classList.contains('activa')) verEquipo(oficinaActivaId, origenEquipo);
}

function bloquearManager(managerId) {
    managersBloqueados.add(managerId);
    refrescarPantallasManagers();
}

function desbloquearManager(managerId) {
    managersBloqueados.delete(managerId);
    refrescarPantallasManagers();
}

// ---------- Utilidades ----------
function uid() { return Math.random().toString(36).slice(2, 10); }

function esperar(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

function horaAhora() {
    return new Date().toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });
}

function formatearFechaHora(iso) { if (!iso) return ''; const d = new Date(iso); return d.toLocaleString('es-MX', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }); } function formatearSoloFecha(iso) { if (!iso) return ''; const d = new Date(iso); return d.toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: 'numeric' }); } function formatearSoloHora(iso) { if (!iso) return ''; const d = new Date(iso); return d.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' }); }

function mostrarPantalla(id) {
    document.querySelectorAll('.pantalla').forEach(p => p.classList.remove('activa'));
    document.getElementById(id).classList.add('activa');
    // Cierra los cilindros 3D (Three.js) que hayan quedado abiertos en otras pantallas:
    // cada uno usa su propio "contexto WebGL" y el navegador solo permite un numero
    // limitado abiertos a la vez, asi que hay que cerrarlos apenas se dejan de ver.
    if (typeof destruirCilindros3DFueraDe === 'function') destruirCilindros3DFueraDe(id);
}

function mostrarModal(id) { document.getElementById(id).classList.add('activo'); }
function cerrarModal(id) { document.getElementById(id).classList.remove('activo'); }

// ============================================================
// BOTON "ATRAS" DEL CELULAR: ya NO debe cerrar la app
// ============================================================
// Como las "pantallas" de esta app son solo mostrar/ocultar partes de la misma
// pagina (nunca se navega a una pagina nueva), el navegador no tenia ningun
// "paso anterior" guardado: el PRIMER toque del boton "Atras" (o el gesto de
// volver) sacaba al manager directo de la app, sin importar en que pantalla
// estuviera. Omar pidio que la app se quede abierta y que solo se cierre con
// un boton explicito ("Cerrar sesión"). Truco estandar para lograrlo:
// guardamos siempre una entrada "de mas" en el historial del navegador; cada
// vez que se dispara el aviso de "atras" (evento popstate), en vez de dejar
// que la app se cierre, hacemos lo mismo que ya hace el boton "✕"/"Cerrar"
// visible de esa pantalla (si lo tiene) y volvemos a agregar la entrada "de
// mas" para que el truco siga funcionando la proxima vez. Si la pantalla
// actual no tiene una accion de "volver" propia (ej. la ruta de trabajo, o el
// saludo inicial), "Atras" simplemente no hace nada: asi la app nunca se
// cierra sola, solo con el boton explicito de "Cerrar sesión".
const accionAlApretarAtras = {
    pantallaLoginAdmin: () => mostrarPantalla('pantallaSelector'),
    pantallaAdmin: () => cerrarSesion(),
    pantallaEquipo: () => volverDeEquipo(),
    pantallaMapaCompleto: () => volverAVistaRuta(),
    pantallaUbicacionVivo: () => volverDeUbicacionVivo(),
    pantallaReporteManager: () => volverDeReporte(),
    pantallaTablero: () => volverDeTablero(),
};

function pantallaActivaId() {
    const el = document.querySelector('.pantalla.activa');
    return el ? el.id : null;
}

function iniciarControlBotonAtras() {
    if (typeof history === 'undefined' || !history.pushState) return; // sin soporte de historial: no se activa el truco, pero tampoco rompe nada
    history.pushState({ quanticaRutasAncla: true }, '');
    window.addEventListener('popstate', () => {
          const idActual = pantallaActivaId();
          const accion = accionAlApretarAtras[idActual];
          history.pushState({ quanticaRutasAncla: true }, '');
          if (accion) accion();
    });
}
iniciarControlBotonAtras();

function distanciaKm(lat1, lon1, lat2, lon2) {
    const R = 6371;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dLat/2)**2 + Math.cos(lat1*Math.PI/180) * Math.cos(lat2*Math.PI/180) * Math.sin(dLon/2)**2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
}

// ---------- Guardar / cargar datos del servidor ----------
// Usamos un "etag" (huella de version) para que dos celulares guardando casi al mismo
// tiempo no se borren los cambios uno al otro. Antes de guardar siempre volvemos a
// traer lo mas reciente del servidor.
let estadoEtag = null;

async function cargarEstado() {
    try {
          const r = await fetch(API, { cache: 'no-store' });
          const data = await r.json();
          estadoEtag = data._etag || null;
          delete data._etag;
          estado = data;
          return true;
    } catch (e) {
          console.error("No se pudo cargar el estado", e);
          // IMPORTANTE: si esto falla (por ejemplo se corto la señal), NO vaciamos
          // "estado". Antes se reemplazaba por { managers: [], clientes: [] }, y si
          // eso pasaba justo dentro de actualizarEstado() se terminaba GUARDANDO esa
          // version vacia y se borraba toda la informacion real del servidor. Ahora
          // dejamos "estado" como estaba (los ultimos datos reales que se cargaron
          // bien) y avisamos con "false" para que quien nos llamo reintente en vez
          // de guardar con los datos a medias.
          return false;
    }
}

async function guardarEstado() {
    try {
          const body = Object.assign({}, estado, { _etag: estadoEtag });
          const r = await fetch(API, { method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body) });
          if (r.status === 409) return false;
        if (!r.ok) { console.error("El servidor respondio con error al guardar", r.status); return false; }
          const data = await r.json();
          if (data.etag) estadoEtag = data.etag;
          return true;
    } catch (e) {
          console.error("No se pudo guardar", e);
          return false;
    }
}

// Aplica un cambio chiquito sobre los datos MAS RECIENTES del servidor y lo guarda.
// Si otro celular o pantalla guardo algo justo antes, vuelve a traer lo nuevo y
// reintenta el mismo cambio en vez de pisar lo que guardo el otro.
async function actualizarEstado(cambiarFn, intentos) {
    const maxIntentos = intentos || 6;
    for (let i = 0; i < maxIntentos; i++) {
          const cargadoBien = await cargarEstado();
          if (!cargadoBien) {
                // No se pudo traer lo mas reciente del servidor: NO aplicamos el
                // cambio ni guardamos nada en este intento (para no arriesgarnos a
                // guardar con datos viejos o a medias), simplemente reintentamos.
                await esperar(300 + i * 200);
                continue;
          }
          await cambiarFn(estado);
          const ok = await guardarEstado();
          if (ok) {
                await esperar(900);
                try {
                      const verif = await fetch(API, { cache: 'no-store' });
                      const verifData = await verif.json();
                      if (verifData._etag === estadoEtag) return true;
                } catch (e) { console.error('No se pudo verificar el guardado', e); }
          }
          await esperar(300 + i * 200);
    }
    return false;
}

// ============================================================
// ARRANQUE
// ============================================================
window.addEventListener('DOMContentLoaded', async () => {
    await cargarEstado();
    const params = new URLSearchParams(window.location.search);
    const managerId = params.get('manager');

                          if (managerId) {
                                const m = estado.managers.find(x => x.id === managerId);
                                if (m) {
                                        if (m.activo === false) {
                                                mostrarPantalla('pantallaCuentaDesactivada');
                                                return;
                                        }
                                        managerActivoId = managerId;
                                        prepararSaludo(m);
                                        mostrarPantalla('pantallaSaludo');
                                        return;
                                }
                          }
    mostrarPantalla('pantallaSelector');
});

function cerrarSesion() {
    detenerRastreoUbicacion();
    managerActivoId = null;
    mostrarPantalla('pantallaSelector');
}

// ============================================================
// LOGIN ADMIN
// ============================================================
function mostrarLoginAdmin() { mostrarPantalla('pantallaLoginAdmin'); }

function validarAdmin() {
    const clave = document.getElementById('claveAdmin').value;
    if (clave === CLAVE_ADMIN) {
          document.getElementById('errorAdmin').textContent = '';
          renderPanelAdmin();
          mostrarPantalla('pantallaAdmin');
    } else {
          document.getElementById('errorAdmin').textContent = 'Clave incorrecta, intenta de nuevo.';
    }
}

// ============================================================
// PANEL ADMIN
// ============================================================
function renderPanelAdmin() {
        const cont = document.getElementById('listaManagers');
        if (estado.managers.length === 0) {
                    cont.innerHTML = `<div class="vacio"><div class="vacio-emoji">🧑‍💼</div>Todavía no tienes managers. Crea el primero arriba.</div>`;
                    return;
        }
        // El panel principal ahora solo muestra OFICINAS: managers sin supervisor
        // asignado (la raiz de cada arbol de jerarquia). Para ver y manejar a sus
        // subordinados se entra con el boton "Ver equipo" de cada oficina.
        const raices = estado.managers.filter(m => !m.supervisorId);
        if (raices.length === 0) {
                    cont.innerHTML = `<div class="vacio"><div class="vacio-emoji">🧑‍💼</div>Todos los managers tienen un supervisor asignado, así que no hay ninguna oficina (raíz) para mostrar aquí. Revisa los supervisores asignados.</div>`;
                    return;
        }
        cont.innerHTML = raices.map(m => {
                    const clientesM = estado.clientes.filter(c => c.managerId === m.id);
                    const { gestionados, porGestionar, citas, retirados } = contarGestion(clientesM);
                    const link = `${window.location.origin}${window.location.pathname}?manager=${m.id}`;
                    const supervisorTxt = m.supervisorId ? ` - Supervisor: ${(estado.managers.find(x => x.id === m.supervisorId) || {}).nombre || '—'}` : '';
                    const puntoInicioTxt = m.puntoInicio && m.puntoInicio.direccion ? ` · Inicio: ${m.puntoInicio.direccion}` : ' · Inicio: sin definir (no es obligatorio; solo ayuda a acomodar mejor su ruta)';
                    const fcAdmin = fechaCargaDe(m.id);
                    const cargaTxt = fcAdmin ? ` · Cartera cargada: ${formatearSoloFecha(fcAdmin)}` : ' · Todavia no se le cargo cartera';
                    // Aviso SOLO para el administrador (nunca se le muestra asi al manager):
                    // le avisa que a esta persona hay que pedirle que active la ubicacion en
                    // su celular, sin necesidad de entrar a "Ver en vivo" uno por uno.
                    const ubicacionTxt = (m.ubicacionPermiso === 'bloqueado' || m.ubicacionPermiso === 'error') ? ' · ⚠️ Pídele que active la ubicación' : '';
                    // Cualquier manager puede ser supervisor de otro (no solo los marcados "Es
                    // oficina"): asi se arman cadenas de varios niveles. candidatosSupervisorPara
                    // ya excluye a la propia persona y a quienes ya esten debajo suyo (para no
                    // crear un ciclo, por ejemplo A supervisando a B y B supervisando a A).
                    const opcionesOficinas = candidatosSupervisorPara(m.id).map(o => `<option value="${o.id}" ${m.supervisorId === o.id ? 'selected' : ''}>${o.nombre}</option>`).join('');
                    // Para facturar por usuario, cada oficina muestra cuantos subordinados
                    // tiene en total y cuantos de ellos estan activos (los desactivados no
                    // deberian cobrarse, pero igual se cuentan para que Omar vea la diferencia).
                    const subsDeM = subordinadosRecursivos(m.id);
                    const subsActivosDeM = subsDeM.filter(s => s.activo !== false).length;
                    const equipoTxt = ` <span class="chip-link" style="cursor:default;">Equipo: ${subsActivosDeM} activo${subsActivosDeM === 1 ? '' : 's'} de ${subsDeM.length} total${subsDeM.length === 1 ? '' : 'es'}</span>`;
                    const bloqueado = managersBloqueados.has(m.id);
                    const acciones = bloqueado
                        ? `<span class="fila-manager-meta" style="font-style:italic;">Procesando, un momento…</span>`
        : `<button class="chip-link" onclick="copiarLink('${link}')">Copiar link</button><button class="btn-chico btn-violeta" onclick="verMiReporte('${m.id}', 'admin')">Reporte</button><button class="btn-chico btn-teal" onclick="abrirModalCartera('${m.id}', '${m.nombre.replace(/'/g,"")}')">+ Cartera</button><button class="btn-chico btn-violeta" onclick="editarCalendarioManager('${m.id}', '${m.nombre.replace(/'/g,"")}')">Calendario</button><button class="btn-chico btn-violeta" onclick="definirPuntoInicio('${m.id}', '${m.nombre.replace(/'/g,"")}')">📍 Punto de inicio</button><button class="btn-chico btn-coral" onclick="verUbicacionEnVivo('${m.id}', 'admin')">🛰️ Ver en vivo</button>${tieneEquipo(m.id) ? `<button class="btn-chico btn-violeta" onclick="verEquipo('${m.id}', 'admin')">Ver equipo</button>` : ''}${m.esOficina ? `<button class="btn-chico btn-ambar" onclick="abrirModalFondo('${m.id}', '${m.nombre.replace(/'/g,"")}')">🖼️ Fondo</button>` : ''}${m.esOficina ? `<button class="btn-chico btn-ambar" onclick="abrirModalFondoVideo('${m.id}', '${m.nombre.replace(/'/g,"")}')">🎬 Video</button>` : ''}${m.esOficina ? `<button class="btn-chico btn-ambar" onclick="abrirModalFondoAudio('${m.id}', '${m.nombre.replace(/'/g,"")}')">🔊 Audio</button>` : ''}<button class="btn-chico btn-ambar" onclick="toggleGrafico3D(this, 'grafico3d-admin-${m.id}', '${m.id}', 'individual')">📊 Ver estadísticas 3D</button><button class="btn-chico btn-ambar" onclick="toggleCilindro3D(this, 'cilindro3d-admin-${m.id}', '${m.id}', 'individual')">🎯 Ver cilindro 3D</button><button class="btn-chico ${m.activo === false ? 'btn-verde' : 'btn-rojo'}" onclick="toggleActivo('${m.id}', ${m.activo === false ? 'true' : 'false'})">${m.activo === false ? 'Activar' : 'Desactivar'}</button><button class="btn-chico btn-vaciar" onclick="vaciarCartera('${m.id}', '${m.nombre.replace(/'/g,"")}')">Borrar</button><button class="btn-chico btn-vaciar" onclick="eliminarManager('${m.id}', '${m.nombre.replace(/'/g,"")}')">Eliminar</button>`;
                    return `<div class="fila-manager"><div class="dona" style="${donaEstilo(clientesM)}" title="${porGestionar} por gestionar, ${gestionados} gestionados, ${citas} citas, ${retirados} retirados"></div><div class="fila-manager-info"><span class="fila-manager-nombre">${m.nombre}${m.esOficina ? ' <span class="chip-link" style="cursor:default;">Oficina</span>' : ''}${equipoTxt}${m.activo === false ? ' <span class="chip-link" style="cursor:default;background:#FEE2E2;color:#7A1F1F;">Desactivado</span>' : ''}${semaforoHTML(m, clientesM, 'semaforo-admin-' + m.id)}</span><span class="fila-manager-meta">${gestionados} gestionados - ${porGestionar} por gestionar - ${citas} citas - ${retirados} retirados${supervisorTxt}${puntoInicioTxt}${cargaTxt}${ubicacionTxt}</span><span class="fila-manager-meta" style="display:flex;gap:10px;align-items:center;margin-top:4px;flex-wrap:wrap;"><label style="display:flex;align-items:center;gap:4px;cursor:pointer;"><input type="checkbox" ${m.esOficina ? 'checked' : ''} onchange="toggleEsOficina('${m.id}', this.checked)" ${bloqueado ? 'disabled' : ''}> Es oficina</label><select style="font-size:12px;padding:2px 4px;border-radius:6px;" onchange="asignarSupervisor('${m.id}', this.value)" ${bloqueado ? 'disabled' : ''}><option value="">Sin supervisor</option>${opcionesOficinas}</select>${selectorVencimientoHTML(m.id, m.fechaVencimiento, bloqueado)}</span></div><div class="fila-manager-acciones">${acciones}</div></div><div id="semaforo-admin-${m.id}"></div><div id="grafico3d-admin-${m.id}"></div><div id="cilindro3d-admin-${m.id}"></div>`;
        }).join('');
}

// ============================================================
// RESPALDOS AUTOMATICOS
// ============================================================
// Cada hora, un robot (funcion programada en el servidor) guarda una copia completa de
// todos los managers y clientes. Aqui solo mostramos esa lista y permitimos restaurar
// una copia si algo se borro por error. Ver netlify/functions/backup-scheduled.js y
// netlify/functions/backups.js para el detalle de como se guardan.
async function verRespaldos() {
        const cont = document.getElementById('listaRespaldos');
        cont.innerHTML = `<p class="texto-suave">Cargando respaldos...</p>`;
        mostrarModal('modalRespaldos');
        try {
                const r = await fetch('/api/backups', { cache: 'no-store' });
                const data = await r.json();
                const respaldos = data.respaldos || [];
                if (respaldos.length === 0) {
                        cont.innerHTML = `<div class="vacio"><div class="vacio-emoji">🕐</div>Todavia no hay respaldos guardados. El primero se hace dentro de la primera hora despues de activar esta funcion.</div>`;
                        return;
                }
                cont.innerHTML = respaldos.map(rp => {
                        const fecha = rp.respaldadoEn ? formatearFechaHora(rp.respaldadoEn) : rp.clave;
                        const esExtra = rp.clave.startsWith('antes-de-restaurar-');
                        return `<div class="fila-manager"><div class="fila-manager-info"><span class="fila-manager-nombre">${fecha}${esExtra ? ' <span class="chip-link" style="cursor:default;">Automatico antes de un restaurar</span>' : ''}</span><span class="fila-manager-meta">${rp.totalManagers} managers - ${rp.totalClientes} clientes</span></div><div class="fila-manager-acciones"><button class="btn-chico btn-vaciar" onclick="restaurarRespaldo('${rp.clave}', '${fecha.replace(/'/g,"")}')">Restaurar esta copia</button></div></div>`;
                }).join('');
        } catch (e) {
                cont.innerHTML = `<p class="texto-suave">No se pudo cargar la lista de respaldos. Revisa tu conexion e intenta de nuevo.</p>`;
        }
}

async function restaurarRespaldo(clave, fechaTexto) {
        if (!confirm(`¿Seguro que quieres restaurar la copia de "${fechaTexto}"? Esto va a reemplazar TODOS los managers y clientes actuales por como estaban en ese momento. Se guarda un respaldo extra de como estaba todo justo antes, por si acaso.`)) return;
        if (!confirm(`Ultima confirmacion: se van a reemplazar todos los datos actuales por el respaldo de "${fechaTexto}". ¿Continuar?`)) return;
        try {
                const r = await fetch('/api/backups', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ clave })
                });
                if (!r.ok) { alert('No se pudo restaurar, intenta de nuevo.'); return; }
                alert('Listo, los datos fueron restaurados.');
                cerrarModal('modalRespaldos');
                await cargarEstado();
                renderPanelAdmin();
        } catch (e) {
                alert('No se pudo restaurar, revisa tu conexion e intenta de nuevo.');
        }
}

// Cuenta clientes por lo que de verdad importa: si ya se les dio seguimiento o no.
// "Gestionado" = ya se le marco algo (sigue activa, no atendio, cita o no volver),
// sin importar si el caso sigue abierto. "Por gestionar" = todavia nadie lo ha tocado.
function contarGestion(clientes) {
    const total = clientes.length;
    const porGestionar = clientes.filter(c => c.estatus === 'pendiente').length;
    const enSeguimiento = clientes.filter(c => c.estatus === 'activo' || c.estatus === 'no_atendio').length;
    const citas = clientes.filter(c => c.estatus === 'cita').length;
    const retirados = clientes.filter(c => c.estatus === 'retirado').length;
    const gestionados = total - porGestionar;
    return { total, porGestionar, gestionados, enSeguimiento, citas, retirados };
}

function donaEstilo(clientes) {
    const total = clientes.length;
    if (total === 0) return 'background:#E2E8F0;';
    const { porGestionar, enSeguimiento, citas } = contarGestion(clientes);
    const p1 = (porGestionar / total) * 360;
    const p2 = p1 + (enSeguimiento / total) * 360;
    const p3 = p2 + (citas / total) * 360;
    return `background:conic-gradient(#8A8F98 0deg ${p1}deg, #7C5CFF ${p1}deg ${p2}deg, #FFB020 ${p2}deg ${p3}deg, #EF4444 ${p3}deg 360deg);`;
}

// Fecha de vencimiento: solo dia (sin hora), la ponen a mano el admin o el manager de oficina.
function formatearFechaSimple(fechaYMD) {
    if (!fechaYMD) return '';
    const d = new Date(fechaYMD + 'T00:00:00');
    return d.toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: 'numeric' });
}

// ============================================================
// SELECTOR DE FECHA DE VENCIMIENTO (3 selects: dia/mes/anio)
// ============================================================
// Antes usabamos <input type="date">, pero el campo del "año" de ese input nativo
// no confirma bien el valor cuando se escriben los digitos uno por uno (se quedaba
// guardando cosas como "0020" en vez de "2026"). Con 3 selects normales esto no puede
// fallar: el usuario elige de una lista, nunca escribe numeros a mano.
function opcionesDia(seleccionado) {
    let html = '<option value="">Día</option>';
    for (let d = 1; d <= 31; d++) {
        const v = String(d).padStart(2, '0');
        html += `<option value="${v}" ${seleccionado === v ? 'selected' : ''}>${d}</option>`;
    }
    return html;
}
function opcionesMes(seleccionado) {
    const meses = ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'];
    let html = '<option value="">Mes</option>';
    meses.forEach((nombre, i) => {
        const v = String(i + 1).padStart(2, '0');
        html += `<option value="${v}" ${seleccionado === v ? 'selected' : ''}>${nombre}</option>`;
    });
    return html;
}
function opcionesAnio(seleccionado) {
    const anioActual = new Date().getFullYear();
    let html = '<option value="">Año</option>';
    for (let a = anioActual; a <= anioActual + 6; a++) {
        html += `<option value="${a}" ${String(seleccionado) === String(a) ? 'selected' : ''}>${a}</option>`;
    }
    return html;
}
// Genera los 3 selects para un manager. "deshabilitado" los apaga mientras ese
// manager tiene una operacion en curso (ver managersBloqueados).
function selectorVencimientoHTML(managerId, fechaYMD, deshabilitado) {
    const partes = (fechaYMD || '').split('-'); // "YYYY-MM-DD"
    const anio = partes[0] || '', mes = partes[1] || '', dia = partes[2] || '';
    const dis = deshabilitado ? 'disabled' : '';
    return `<span class="selector-vencimiento" data-manager="${managerId}">Vencimiento:
        <select class="select-mini select-dia" onchange="recalcularVencimiento(this)" ${dis}>${opcionesDia(dia)}</select>
        <select class="select-mini select-mes" onchange="recalcularVencimiento(this)" ${dis}>${opcionesMes(mes)}</select>
        <select class="select-mini select-anio" onchange="recalcularVencimiento(this)" ${dis}>${opcionesAnio(anio)}</select>
    </span>`;
}
// Se dispara cuando el usuario cambia cualquiera de los 3 selects. Solo guarda
// cuando los 3 tienen un valor elegido (o cuando los 3 quedan vacios, para borrar
// la fecha); si esta a medias, espera a que termine de elegir.
function recalcularVencimiento(elCambiado) {
    const contenedor = elCambiado.closest('.selector-vencimiento');
    const managerId = contenedor.getAttribute('data-manager');
    const selects = contenedor.querySelectorAll('select');
    const dia = selects[0].value, mes = selects[1].value, anio = selects[2].value;
    if (dia && mes && anio) {
        actualizarVencimiento(managerId, `${anio}-${mes}-${dia}`);
    } else if (!dia && !mes && !anio) {
        actualizarVencimiento(managerId, '');
    }
}

function diasActivaCartera(clientes) {
        const fechas = clientes.map(c => c.fechaCarga).filter(Boolean);
        if (fechas.length === 0) return 1;
        const minFecha = fechas.reduce((a, b) => (a < b ? a : b));
        const inicio = new Date(minFecha); inicio.setHours(0, 0, 0, 0);
        const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
        const dias = Math.round((hoy - inicio) / 86400000) + 1;
        return Math.max(1, dias);
}

// Fecha (la mas antigua) en que se cargo la cartera/ruta que un manager tiene AHORA
// MISMO. Como "Cargar cartera" siempre reemplaza toda la lista anterior por una lista
// nueva de una sola vez, todos los clientes actuales de un manager comparten (casi)
// la misma fechaCarga -- por eso alcanza con tomar la mas antigua de todas. Si despues
// se le agrego a mano un cliente suelto a esa misma ruta, su fechaCarga seria mas
// reciente, pero al quedarnos con la MAS ANTIGUA seguimos mostrando la fecha en que se
// cargo la ruta original, que es la que de verdad importa aca. Devuelve null si el
// manager todavia no tiene ningun cliente cargado.
function fechaCargaDe(managerId) {
        const clientes = estado.clientes.filter(c => c.managerId === managerId);
        const fechas = clientes.map(c => c.fechaCarga).filter(Boolean);
        if (fechas.length === 0) return null;
        return fechas.reduce((a, b) => (a < b ? a : b));
}

function clientesPorDia(clientes) {
        const visitados = clientes.filter(c => c.fechaHoraLlegada).length;
        const dias = diasActivaCartera(clientes);
        return dias > 0 ? visitados / dias : 0;
}

// Version "cruda" de fechaEstimadaFin: en vez de devolver el texto ya formateado,
// devuelve el objeto Date (para poder compararlo con la fecha de vencimiento), o el
// texto 'completado' si ya no quedan pendientes, o null si todavia no hay ritmo
// suficiente para estimar (cero visitas hechas todavia).
function fechaEstimadaFinRaw(clientes) {
        const pendientes = clientes.filter(c => !c.fechaHoraLlegada && c.estatus !== 'retirado').length;
        if (pendientes === 0) return 'completado';
        const ritmo = clientesPorDia(clientes);
        if (ritmo <= 0) return null;
        const diasRestantes = Math.ceil(pendientes / ritmo);
        const fecha = new Date();
        fecha.setHours(0, 0, 0, 0);
        fecha.setDate(fecha.getDate() + diasRestantes);
        return fecha;
}

function fechaEstimadaFin(clientes) {
        const raw = fechaEstimadaFinRaw(clientes);
        if (raw === 'completado') return 'Completado';
        if (raw === null) return null;
        return raw.toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: 'numeric' });
}

// ============================================================
// SEMAFORO DE CUMPLIMIENTO (verde / amarillo / rojo / gris)
// ============================================================
// Compara, para cada manager, cuantas visitas le faltan y a que ritmo esta trabajando
// contra la fecha limite (vencimiento) que le puso el admin. Asi se ve de un vistazo
// quien va bien, quien esta en riesgo y quien va mal, sin tener que leer los numeros.
//  - Gris: el manager no tiene fecha de vencimiento puesta, no se puede medir.
//  - Verde: al ritmo actual, termina a tiempo (o ya termino).
//  - Amarillo: al ritmo actual, terminaria hasta 3 dias despues de la fecha limite.
//  - Rojo: terminaria mas de 3 dias tarde, o la fecha limite ya paso y le quedan clientes.
function calcularSemaforo(manager, clientes) {
        if (!manager.fechaVencimiento) {
                return { color: 'gris', texto: `${manager.nombre} no tiene fecha límite puesta todavía, así que no se puede saber si va bien o mal. Ponle un vencimiento para poder medirlo.` };
        }
        const vencimiento = new Date(manager.fechaVencimiento + 'T00:00:00');
        const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
        const pendientes = clientes.filter(c => !c.fechaHoraLlegada && c.estatus !== 'retirado').length;
        const vencimientoTxt = formatearFechaSimple(manager.fechaVencimiento);

        if (pendientes === 0) {
                return { color: 'verde', texto: `${manager.nombre} ya terminó toda su cartera. Fecha límite: ${vencimientoTxt}.` };
        }

        const diasHastaVencimiento = Math.round((vencimiento - hoy) / 86400000);
        const finEstimadoRaw = fechaEstimadaFinRaw(clientes);

        if (finEstimadoRaw === null) {
                // Todavia no ha registrado ninguna visita, no hay ritmo para calcular.
                if (diasHastaVencimiento < 0) {
                        return { color: 'rojo', texto: `${manager.nombre}: la fecha límite (${vencimientoTxt}) ya pasó y todavía tiene ${pendientes} clientes pendientes, sin ninguna visita registrada.` };
                }
                return { color: 'amarillo', texto: `${manager.nombre} todavía no registra visitas. Le quedan ${pendientes} clientes y ${diasHastaVencimiento} día${diasHastaVencimiento === 1 ? '' : 's'} hasta la fecha límite (${vencimientoTxt}).` };
        }

        const finEstimadoTxt = finEstimadoRaw.toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: 'numeric' });
        const diasDiferencia = Math.round((finEstimadoRaw - vencimiento) / 86400000); // positivo = terminaria tarde

        if (diasDiferencia <= 0) {
                return { color: 'verde', texto: `${manager.nombre} va bien: al ritmo actual terminaría el ${finEstimadoTxt}, a tiempo para la fecha límite (${vencimientoTxt}). Le quedan ${pendientes} clientes.` };
        }
        if (diasDiferencia <= 3) {
                return { color: 'amarillo', texto: `${manager.nombre} está en riesgo: al ritmo actual terminaría el ${finEstimadoTxt}, ${diasDiferencia} día${diasDiferencia === 1 ? '' : 's'} después de la fecha límite (${vencimientoTxt}). Le quedan ${pendientes} clientes.` };
        }
        return { color: 'rojo', texto: `${manager.nombre} va mal: al ritmo actual terminaría el ${finEstimadoTxt}, ${diasDiferencia} días después de la fecha límite (${vencimientoTxt}). Le quedan ${pendientes} clientes.` };
}

// Dibuja el circulo de color (semaforo) listo para insertar en una fila. Al tocarlo,
// despliega/oculta el detalle en el contenedor indicado (mismo patron que los graficos 3D).
function semaforoHTML(manager, clientes, contenedorId) {
        const { color, texto } = calcularSemaforo(manager, clientes);
        const textoSeguro = texto.replace(/'/g, "\\'").replace(/"/g, '&quot;');
        return `<span class="semaforo semaforo-${color}" title="${texto.replace(/"/g,'&quot;')}" onclick="toggleSemaforoDetalle(this, '${contenedorId}', '${textoSeguro}')"></span>`;
}

function toggleSemaforoDetalle(el, contenedorId, texto) {
        const cont = document.getElementById(contenedorId);
        if (!cont) return;
        cont.innerHTML = cont.innerHTML ? '' : `<p class="texto-suave" style="margin:6px 0 0;">🚦 ${texto}</p>`;
}

function tasaEfectividad(clientes) {
        const citas = clientes.filter(c => c.estatus === 'cita').length;
        const retirados = clientes.filter(c => c.estatus === 'retirado').length;
        const denom = citas + retirados;
        return denom > 0 ? Math.round((citas / denom) * 100) : null;
}

function subManagersDe(oficinaId) {
        return estado.managers.filter(m => m.supervisorId === oficinaId);
}

// ------------------------------------------------------------------
// JERARQUIA DE VARIOS NIVELES (oficinas con sub-managers que a su vez
// tienen sus propios sub-managers, y asi hacia abajo las veces que haga
// falta). Estas funciones son las que hacen que alguien "de arriba" pueda
// ver y manejar a TODOS los que estan debajo de el, no solo a su gente
// directa.
// ------------------------------------------------------------------

// Devuelve TODOS los subordinados de un manager sin importar cuantos
// niveles de profundidad tengan debajo (hijos directos, nietos,
// bisnietos...). Ejemplo: si Ana supervisa a Luis, y Luis a su vez
// supervisa a Pedro, subordinadosRecursivos('idDeAna') trae tanto a Luis
// como a Pedro. Se usa en todo lo que sea "ver/manejar mi equipo completo"
// (a diferencia de subManagersDe, que solo trae un nivel). Tiene
// proteccion contra ciclos para nunca entrar en un bucle infinito.
function subordinadosRecursivos(managerId) {
        const resultado = [];
        const vistos = new Set([managerId]);
        let pendientes = [managerId];
        while (pendientes.length > 0) {
                const directos = estado.managers.filter(m => pendientes.includes(m.supervisorId) && !vistos.has(m.id));
                if (directos.length === 0) break;
                directos.forEach(m => vistos.add(m.id));
                resultado.push(...directos);
                pendientes = directos.map(m => m.id);
        }
        return resultado;
}

// Dice si "posibleDescendienteId" esta en algun nivel debajo de "deId"
// (hijo, nieto, etc.). Sirve para no dejar asignar como supervisor de
// alguien a una persona que ya esta debajo de el mismo: eso crearia un
// ciclo (A supervisa a B, B supervisa a A) y la app entraria en un bucle.
function esDescendienteDe(posibleDescendienteId, deId) {
        return subordinadosRecursivos(deId).some(m => m.id === posibleDescendienteId);
}

// Todos los managers que hoy podrian ser el supervisor de "managerId":
// cualquiera menos el mismo y menos quienes ya esten debajo suyo (para no
// crear ciclos). Si managerId es null (se esta creando un manager nuevo
// que todavia no existe), se puede elegir cualquiera.
function candidatosSupervisorPara(managerId) {
        if (!managerId) return estado.managers;
        return estado.managers.filter(m => m.id !== managerId && !esDescendienteDe(m.id, managerId));
}

// Un manager "tiene equipo" (puede entrar a "Mi equipo" / "Ver equipo") si
// al menos una persona lo tiene como supervisor, sin importar si esta
// marcado como "Es oficina" o no. Antes esto dependia solo del casillero
// "Es oficina", lo que limitaba la app a un unico nivel de jerarquia. Con
// esto, cualquier persona que tenga gente debajo (aunque ella misma
// tambien tenga un jefe arriba) puede ver y manejar a todo su equipo.
function tieneEquipo(managerId) {
        return estado.managers.some(m => m.supervisorId === managerId);
}

// ============================================================
// METRICAS NUEVAS PARA EL TABLERO INTERACTIVO Y LOS EXCEL
// ============================================================

// Cuantos dias en promedio tarda un cliente desde que se carga (fechaCarga) hasta que
// el manager lo gestiona por primera vez (fechaHoraLlegada). Solo cuenta los clientes
// que YA se gestionaron; null si todavia no hay ninguno para calcular el promedio.
function tiempoPromedioRespuesta(clientes) {
        const gestionados = clientes.filter(c => c.fechaCarga && c.fechaHoraLlegada);
        if (gestionados.length === 0) return null;
        const totalDias = gestionados.reduce((suma, c) => {
                    const carga = new Date(c.fechaCarga);
                    const gestion = new Date(c.fechaHoraLlegada);
                    return suma + Math.max(0, (gestion - carga) / 86400000);
        }, 0);
        return Math.round((totalDias / gestionados.length) * 10) / 10; // 1 decimal
}

// De todos los clientes ya gestionados, que porcentaje quedo en "no atendio" (nadie
// contesto). Ayuda a ver si un manager esta teniendo problemas para encontrar gente
// en casa. Null si todavia no hay ningun gestionado.
function tasaNoAtendio(clientes) {
        const { gestionados } = contarGestion(clientes);
        if (gestionados === 0) return null;
        const noAtendio = clientes.filter(c => c.estatus === 'no_atendio').length;
        return Math.round((noAtendio / gestionados) * 100);
}

// Ordena a los sub-managers de una oficina de mayor a menor % de avance, y les asigna
// una posicion (1 = el que mas avanzo). Sirve tanto para el ranking visual de la
// oficina como para mostrarle a cada manager "vas en el puesto X de Y de tu equipo".
function rankingPorAvance(oficinaId) {
        const subs = subManagersDe(oficinaId);
        const filas = subs.map(m => {
                    const clientesM = estado.clientes.filter(c => c.managerId === m.id);
                    const { total, gestionados } = contarGestion(clientesM);
                    const avance = total > 0 ? Math.round((gestionados / total) * 100) : 0;
                    return { manager: m, total, gestionados, avance };
        });
        filas.sort((a, b) => b.avance - a.avance);
        filas.forEach((f, i) => { f.posicion = i + 1; });
        return filas;
}

// Busca la posicion de UN manager dentro del ranking de su propia oficina. Devuelve
// null si no pertenece a ninguna oficina (por ejemplo, si el manager de oficina no
// tiene ningun sub-manager todavia, o si el mismo es la oficina).
function posicionEnEquipo(manager) {
        // Se compara contra sus companeros de equipo: los que comparten el MISMO
        // supervisor directo que el (no contra toda la empresa), asi que esto sirve
        // igual de bien para alguien que depende de la oficina como para alguien que
        // depende de un sub-manager intermedio.
        if (!manager || !manager.supervisorId) return null;
        const ranking = rankingPorAvance(manager.supervisorId);
        const fila = ranking.find(f => f.manager.id === manager.id);
        if (!fila) return null;
        return { posicion: fila.posicion, deCuantos: ranking.length, avance: fila.avance };
}

// Cuenta cuantas gestiones (visitas ya hechas) cayeron en cada dia de la semana, para
// ver que dias rinden mas. Empieza en Lunes porque es mas natural para una semana
// laboral que empezar en Domingo.
function distribucionPorDiaSemana(clientes) {
        const nombres = ['Domingo', 'Lunes', 'Martes', 'Miercoles', 'Jueves', 'Viernes', 'Sabado'];
        const conteo = [0, 0, 0, 0, 0, 0, 0];
        clientes.forEach(c => {
                    if (!c.fechaHoraLlegada) return;
                    conteo[new Date(c.fechaHoraLlegada).getDay()]++;
        });
        const orden = [1, 2, 3, 4, 5, 6, 0]; // Lunes..Domingo
        return orden.map(i => ({ dia: nombres[i], cantidad: conteo[i] }));
}

// ---- Historial diario (para la curva de avance en el tiempo) ----
// Se guarda una vez al dia desde el servidor (netlify/functions/historial-scheduled.js).
// Aqui solo lo leemos. Se guarda en cache dentro de la sesion del navegador para no
// pedirlo de nuevo cada vez que se abre el tablero.
let historialCache = null;
async function obtenerHistorial() {
        if (historialCache) return historialCache;
        try {
                    const r = await fetch('/api/historial');
                    const data = await r.json();
                    historialCache = data.dias || [];
        } catch (e) {
                    console.error('No se pudo cargar el historial', e);
                    historialCache = [];
        }
        return historialCache;
}

// Arma la serie de tiempo (un punto por dia) del % de avance promedio de un conjunto
// de managers (managerIds). Si un dia no tiene foto guardada de ninguno de esos
// managers, ese punto queda en null (por ejemplo, dias antes de que empezara a
// guardarse el historial).
function serieAvanceEnTiempo(dias, managerIds) {
        return dias.map(dia => {
                    const snaps = (dia.snapshots || []).filter(s => managerIds.includes(s.managerId));
                    const avance = snaps.length > 0
                        ? Math.round(snaps.reduce((suma, s) => suma + s.avance, 0) / snaps.length)
                        : null;
                    return { fecha: dia.fecha, avance };
        });
}

async function vaciarCartera(managerId, nombre) {
    const clientesM = estado.clientes.filter(c => c.managerId === managerId);
    if (clientesM.length === 0) { alert('Ese manager ya no tiene clientes cargados.'); return; }
    if (managersBloqueados.has(managerId)) { alert('Ya hay una operacion en curso para este manager, espera a que termine.'); return; }
    if (!confirm(`¿Seguro que quieres borrar los ${clientesM.length} clientes de "${nombre}"? Esto no se puede deshacer.`)) return;
    if (!confirm(`Última confirmación: se van a borrar ${clientesM.length} clientes de "${nombre}" para siempre.`)) return;
    // Bloqueamos este manager (se deshabilitan sus botones en pantalla) mientras se guarda
    // el borrado, para que no se pueda lanzar una carga de cartera nueva al mismo tiempo
    // y choquen los dos guardados (eso era lo que hacia que la cartera borrada reapareciera).
    bloquearManager(managerId);
    const ok = await actualizarEstado((est) => {
          est.clientes = est.clientes.filter(c => c.managerId !== managerId);
    });
    if (!ok) alert('No se pudo borrar, intenta de nuevo.');
    desbloquearManager(managerId);
}

async function eliminarManager(managerId, nombre) {
        const clientesM = estado.clientes.filter(c => c.managerId === managerId);
        if (managersBloqueados.has(managerId)) { alert('Ya hay una operacion en curso para este manager, espera a que termine.'); return; }
        const mensaje = clientesM.length > 0
            ? `Seguro que quieres eliminar a "${nombre}" para siempre? Tambien se borraran sus ${clientesM.length} clientes cargados y el link que le compartiste dejara de funcionar. Esto no se puede deshacer.`
                    : `Seguro que quieres eliminar a "${nombre}" para siempre? El link que le compartiste dejara de funcionar. Esto no se puede deshacer.`;
        if (!confirm(mensaje)) return;
        if (!confirm(`Ultima confirmacion: se va a eliminar al manager "${nombre}" para siempre.`)) return;
        bloquearManager(managerId);
        const ok = await actualizarEstado((est) => {
                    est.managers = est.managers.filter(m => m.id !== managerId);
                    est.clientes = est.clientes.filter(c => c.managerId !== managerId);
        });
        if (!ok) alert('No se pudo eliminar, intenta de nuevo.');
        desbloquearManager(managerId);
}

function copiarLink(link) { navigator.clipboard.writeText(link).then(() => alert(`Link copiado: ${link} - enviaselo a tu manager por WhatsApp.`)).catch(() => prompt('No se pudo copiar automatico. Copia este link a mano:', link)); }

async function crearManager() {
        const nombre = document.getElementById('nombreNuevoManager').value.trim();
        if (!nombre) return;
        const esOficina = document.getElementById('nuevoManagerEsOficina').checked;
        const supervisorId = document.getElementById('nuevoManagerSupervisor').value || null;
        const nuevoId = uid();
        // "if (!existe) push" en vez de "push" a secas: actualizarEstado puede reintentar
        // varias veces si la verificacion posterior al guardado tarda mas de la cuenta
        // (aunque el guardado si haya funcionado). Sin este chequeo, cada reintento
        // agregaba OTRA copia del mismo manager -> aparecian managers duplicados.
        const ok = await actualizarEstado((est) => {
                    if (!est.managers.some(m => m.id === nuevoId)) {
                                est.managers.push({ id: nuevoId, nombre, activo: true, jornadaInicio: null, jornadaFin: null, esOficina, supervisorId });
                    }
        });
        document.getElementById('nombreNuevoManager').value = '';
        document.getElementById('nuevoManagerEsOficina').checked = false;
        cerrarModal('modalNuevoManager');
        if (!ok) alert('No se pudo guardar el nuevo manager, revisa tu conexion e intenta de nuevo.');
        renderPanelAdmin();
}

// Deja que Omar (admin) pegue, por cada manager, el link de su calendario de citas
// de Quantica360/GHL. Ese link se usa despues en abrirCalendarioYAgendar() para abrir
// el calendario correcto de cada manager con los datos del cliente ya prellenados.
async function editarCalendarioManager(managerId, nombre) {
    const m = estado.managers.find(x => x.id === managerId);
    const actual = (m && m.calendarioUrl) || '';
    const url = prompt('Pega el link del calendario de citas de "' + nombre + '" (el mismo que usas en Quantica360 / GHL):', actual);
    if (url === null) return;
    const ok = await actualizarEstado((est) => {
        const mm = est.managers.find(x => x.id === managerId);
        if (mm) mm.calendarioUrl = url.trim();
    });
    if (!ok) { alert('No se pudo guardar el link del calendario, intenta de nuevo.'); return; }
    refrescarPantallasManagers();
}

// Deja que Omar (admin) le fije a un manager una direccion desde donde SIEMPRE debe
// empezar su ruta del dia (ej. su casa u oficina), en vez de usar el GPS del celular
// o el primer cliente pendiente. Usa un prompt() simple, igual que copiarLink() mas
// arriba, porque es una accion ocasional de admin, no algo que el manager toque a diario.
// Dejar el campo en blanco quita el punto de inicio fijo (vuelve a usar el GPS).
async function definirPuntoInicio(managerId, nombreManager) {
    const m = estado.managers.find(x => x.id === managerId);
    if (!m) return;
    const actual = m.puntoInicio && m.puntoInicio.direccion ? m.puntoInicio.direccion : '';
    const direccion = prompt(`¿Desde qué dirección debe empezar SIEMPRE la ruta de "${nombreManager}"? (calle, ciudad, estado)\n\nDéjalo en blanco y presiona Aceptar para quitarlo y volver a usar el GPS del celular.`, actual);
    if (direccion === null) return; // cancelo

    if (!direccion.trim()) {
        const ok = await actualizarEstado((est) => {
            const mm = est.managers.find(x => x.id === managerId);
            if (mm) mm.puntoInicio = null;
        });
        if (!ok) { alert('No se pudo guardar el cambio, intenta de nuevo.'); return; }
        alert(`Listo. "${nombreManager}" ahora usará el GPS del celular para empezar su ruta.`);
        refrescarPantallasManagers();
        return;
    }

    const coords = await geocodificar(direccion.trim());
    if (!coords) {
        alert('No se pudo ubicar esa dirección en el mapa. Revisa que tenga calle, ciudad y estado, e intenta de nuevo.');
        return;
    }

    const ok = await actualizarEstado((est) => {
        const mm = est.managers.find(x => x.id === managerId);
        if (mm) mm.puntoInicio = { direccion: direccion.trim(), lat: coords.lat, lng: coords.lng };
    });
    if (!ok) { alert('No se pudo guardar el punto de inicio, intenta de nuevo.'); return; }
    alert(`Listo. "${nombreManager}" ahora empezará su ruta siempre desde: ${direccion.trim()}`);
    refrescarPantallasManagers();
}

function abrirModalNuevoManager() {
        const sel = document.getElementById('nuevoManagerSupervisor');
        // Un manager nuevo todavia no existe, asi que no puede haber ciclos: se puede
        // elegir como supervisor a cualquiera de los managers ya creados.
        const opciones = candidatosSupervisorPara(null).map(m => `<option value="${m.id}">${m.nombre}</option>`).join('');
        sel.innerHTML = `<option value="">Sin supervisor</option>${opciones}`;
        document.getElementById('nuevoManagerEsOficina').checked = false;
        mostrarModal('modalNuevoManager');
}

async function toggleEsOficina(managerId, valor) {
        const ok = await actualizarEstado((est) => {
                    const m = est.managers.find(x => x.id === managerId);
                    if (m) m.esOficina = valor;
        });
        if (!ok) alert('No se pudo guardar el cambio, intenta de nuevo.');
        refrescarPantallasManagers();
}

// Activa o desactiva la cuenta de un manager (de oficina o general) sin borrar sus datos.
// Un manager desactivado no puede entrar a su link ni comenzar su ruta hasta que lo
// reactives; sus clientes y su historial se quedan intactos, solo se bloquea el acceso.
async function toggleActivo(managerId, valor) {
        if (managersBloqueados.has(managerId)) { alert('Ya hay una operacion en curso para este manager, espera a que termine.'); return; }
        const m = estado.managers.find(x => x.id === managerId);
        const nombre = m ? m.nombre : 'este manager';
        if (valor === false && !confirm(`¿Seguro que quieres desactivar a "${nombre}"? No podra entrar a su cuenta hasta que la reactives. Sus clientes y su historial no se borran.`)) return;
        const ok = await actualizarEstado((est) => {
                    const mm = est.managers.find(x => x.id === managerId);
                    if (mm) mm.activo = valor;
        });
        if (!ok) alert('No se pudo guardar el cambio, intenta de nuevo.');
        refrescarPantallasManagers();
}

async function asignarSupervisor(managerId, supervisorId) {
        // Proteccion contra ciclos: no dejar asignar como supervisor a alguien que ya
        // esta debajo de este manager (eso haria que se supervisaran mutuamente y la
        // app entraria en un bucle infinito al calcular equipos).
        if (supervisorId && (supervisorId === managerId || esDescendienteDe(supervisorId, managerId))) {
                    alert('No se puede asignar como supervisor a alguien que ya esta debajo de este manager (eso crearia un ciclo). Elegi otra persona.');
                    refrescarPantallasManagers();
                    return;
        }
        const ok = await actualizarEstado((est) => {
                    const m = est.managers.find(x => x.id === managerId);
                    if (m) m.supervisorId = supervisorId || null;
        });
        if (!ok) alert('No se pudo guardar el cambio, intenta de nuevo.');
        refrescarPantallasManagers();
}

// Fecha limite manual por manager. La puede poner el admin (desde el panel) o un
// manager de oficina (desde "Ver equipo", solo para su propia gente).
async function actualizarVencimiento(managerId, valor) {
        const ok = await actualizarEstado((est) => {
                    const m = est.managers.find(x => x.id === managerId);
                    if (m) m.fechaVencimiento = valor || null;
        });
        if (!ok) alert('No se pudo guardar la fecha de vencimiento, intenta de nuevo.');
        if (oficinaActivaId) {
                    verEquipo(oficinaActivaId, origenEquipo);
        } else {
                    renderPanelAdmin();
        }
}

let oficinaActivaId = null;
let origenEquipo = 'saludo';

function verEquipo(oficinaId, origen) {
        oficinaActivaId = oficinaId;
        origenEquipo = origen || 'saludo';
        const oficina = estado.managers.find(m => m.id === oficinaId);
        if (!oficina) return;
        document.getElementById('equipoNombreOficina').textContent = oficina.nombre;
        // subordinadosRecursivos (no solo subManagersDe) para traer a TODOS los que
        // estan debajo, sin importar cuantos niveles de profundidad tengan.
        const subs = subordinadosRecursivos(oficinaId);
        const idsSubs = subs.map(m => m.id);
        const clientesEquipo = estado.clientes.filter(c => idsSubs.includes(c.managerId));

        document.getElementById('equipoDona').setAttribute('style', `width:64px;height:64px;border-radius:50%;flex-shrink:0;${donaEstilo(clientesEquipo)}`);
        const { gestionados: gestionadosEq, porGestionar: porGestionarEq, citas: citasEq, retirados: retiradosEq } = contarGestion(clientesEquipo);
        document.getElementById('equipoResumenTexto').textContent = `${clientesEquipo.length} clientes en total del equipo - ${gestionadosEq} gestionados - ${porGestionarEq} por gestionar - ${citasEq} citas - ${retiradosEq} no volver`;

        const efectividadEq = tasaEfectividad(clientesEquipo);
        const diasEq = diasActivaCartera(clientesEquipo);
        const ritmoEq = clientesPorDia(clientesEquipo);
        const finEq = fechaEstimadaFin(clientesEquipo);
        document.getElementById('equipoStatsTexto').innerHTML = `<b>Tasa de efectividad:</b> ${efectividadEq != null ? efectividadEq + '%' : 'Sin datos aun'} &nbsp;·&nbsp; <b>Dias activa:</b> ${diasEq} &nbsp;·&nbsp; <b>Clientes/dia:</b> ${ritmoEq.toFixed(1)} &nbsp;·&nbsp; <b>Fin estimado:</b> ${finEq || 'Sin datos aun'}`;

        document.getElementById('listaEquipo').innerHTML = subs.length === 0
            ? `<div class="vacio"><div class="vacio-emoji">🧑‍💼</div>Todavia no tienes a nadie en tu equipo.</div>`
                    : subs.map(m => {
                                    const clientesM = estado.clientes.filter(c => c.managerId === m.id);
                                    const { gestionados, porGestionar, citas, retirados } = contarGestion(clientesM);
                                    const bloqueado = managersBloqueados.has(m.id);
                                    const link = `${window.location.origin}${window.location.pathname}?manager=${m.id}`;
                                    const fcEquipo = fechaCargaDe(m.id);
                                    const cargaTxtEquipo = fcEquipo ? ` - Cartera cargada: ${formatearSoloFecha(fcEquipo)}` : ' - Todavia no se le cargo cartera';
                                    // Mismo aviso que en el panel principal, pero aqui (solo para el admin que
                                    // entra a "Ver equipo"): a esta persona hay que pedirle que active la
                                    // ubicacion en su celular.
                                    const ubicacionTxtEquipo = (m.ubicacionPermiso === 'bloqueado' || m.ubicacionPermiso === 'error') ? ' · ⚠️ Pídele que active la ubicación' : '';
                                    // Si esta persona a su vez tiene su propio equipo debajo, se le agrega un
                                    // boton "Ver equipo" para poder entrar puntualmente a ver solo esa rama.
                                    const subEquipoTxt = tieneEquipo(m.id) ? ` - Tiene su propio equipo (${subordinadosRecursivos(m.id).length})` : '';
                                    const botonVerEquipo = tieneEquipo(m.id) ? `<button class="btn-chico btn-violeta" onclick="verEquipo('${m.id}', 'equipo')">Ver su equipo</button>` : '';
                                    // Mismos controles de administracion que el panel principal (Calendario,
                                    // Punto de inicio, Fondo/Video/Audio, Activar/Desactivar, Eliminar, Es
                                    // oficina, Supervisor): se agregan aqui porque el panel principal ahora
                                    // solo muestra oficinas (raices), y estos subordinados ya no aparecen ahi.
                                    const opcionesOficinasSub = candidatosSupervisorPara(m.id).map(o => `<option value="${o.id}" ${m.supervisorId === o.id ? 'selected' : ''}>${o.nombre}</option>`).join('');
                                    const acciones = bloqueado
                                        ? `<span class="fila-manager-meta" style="font-style:italic;">Procesando, un momento…</span>`
                                        : `<button class="chip-link" onclick="copiarLink('${link}')">Copiar link</button><button class="btn-chico btn-violeta" onclick="verMiReporte('${m.id}', 'equipo')">Reporte</button><button class="btn-chico btn-teal" onclick="abrirModalCartera('${m.id}', '${m.nombre.replace(/'/g,"")}')">+ Cartera</button><button class="btn-chico btn-violeta" onclick="editarCalendarioManager('${m.id}', '${m.nombre.replace(/'/g,"")}')">Calendario</button><button class="btn-chico btn-violeta" onclick="definirPuntoInicio('${m.id}', '${m.nombre.replace(/'/g,"")}')">📍 Punto de inicio</button><button class="btn-chico btn-coral" onclick="verUbicacionEnVivo('${m.id}', 'equipo')">🛰️ Ver en vivo</button>${botonVerEquipo}${m.esOficina ? `<button class="btn-chico btn-ambar" onclick="abrirModalFondo('${m.id}', '${m.nombre.replace(/'/g,"")}')">🖼️ Fondo</button>` : ''}${m.esOficina ? `<button class="btn-chico btn-ambar" onclick="abrirModalFondoVideo('${m.id}', '${m.nombre.replace(/'/g,"")}')">🎬 Video</button>` : ''}${m.esOficina ? `<button class="btn-chico btn-ambar" onclick="abrirModalFondoAudio('${m.id}', '${m.nombre.replace(/'/g,"")}')">🔊 Audio</button>` : ''}<button class="btn-chico btn-ambar" onclick="toggleGrafico3D(this, 'grafico3d-equipo-${m.id}', '${m.id}', 'individual')">📊 Ver estadísticas 3D</button><button class="btn-chico btn-ambar" onclick="toggleCilindro3D(this, 'cilindro3d-equipo-${m.id}', '${m.id}', 'individual')">🎯 Ver cilindro 3D</button><button class="btn-chico ${m.activo === false ? 'btn-verde' : 'btn-rojo'}" onclick="toggleActivo('${m.id}', ${m.activo === false ? 'true' : 'false'})">${m.activo === false ? 'Activar' : 'Desactivar'}</button><button class="btn-chico btn-vaciar" onclick="vaciarCartera('${m.id}', '${m.nombre.replace(/'/g,"")}')">Borrar</button><button class="btn-chico btn-vaciar" onclick="eliminarManager('${m.id}', '${m.nombre.replace(/'/g,"")}')">Eliminar</button>`;
                                    return `<div class="fila-manager"><div class="dona" style="${donaEstilo(clientesM)}" title="${porGestionar} por gestionar, ${gestionados} gestionados, ${citas} citas, ${retirados} retirados"></div><div class="fila-manager-info"><span class="fila-manager-nombre">${m.nombre}${m.esOficina ? ' <span class="chip-link" style="cursor:default;">Oficina</span>' : ''}${m.activo === false ? ' <span class="chip-link" style="cursor:default;background:#FEE2E2;color:#7A1F1F;">Desactivado</span>' : ''}${semaforoHTML(m, clientesM, 'semaforo-equipo-' + m.id)}</span><span class="fila-manager-meta">${clientesM.length} clientes - ${gestionados} gestionados - ${porGestionar} por gestionar - ${citas} citas - ${retirados} retirados${cargaTxtEquipo}${subEquipoTxt}${ubicacionTxtEquipo}</span><span class="fila-manager-meta" style="display:flex;gap:10px;align-items:center;margin-top:4px;flex-wrap:wrap;"><label style="display:flex;align-items:center;gap:4px;cursor:pointer;"><input type="checkbox" ${m.esOficina ? 'checked' : ''} onchange="toggleEsOficina('${m.id}', this.checked)" ${bloqueado ? 'disabled' : ''}> Es oficina</label><select style="font-size:12px;padding:2px 4px;border-radius:6px;" onchange="asignarSupervisor('${m.id}', this.value)" ${bloqueado ? 'disabled' : ''}><option value="">Sin supervisor</option>${opcionesOficinasSub}</select>${selectorVencimientoHTML(m.id, m.fechaVencimiento, bloqueado)}</span></div><div class="fila-manager-acciones">${acciones}</div></div><div id="semaforo-equipo-${m.id}"></div><div id="grafico3d-equipo-${m.id}"></div><div id="cilindro3d-equipo-${m.id}"></div>`;
                    }).join('');

        mostrarPantalla('pantallaEquipo');
}

function volverDeEquipo() {
        if (origenEquipo === 'admin') {
                    renderPanelAdmin();
                    mostrarPantalla('pantallaAdmin');
        } else {
                    mostrarPantalla('pantallaSaludo');
        }
}

let managerCarteraActual = null;
let cargaCarteraToken = 0;
let cargaCarteraActiva = false;

function abrirModalCartera(managerId, nombre) {
        if (managersBloqueados.has(managerId)) { alert('Ya hay una operacion en curso para este manager, espera a que termine.'); return; }
        managerCarteraActual = managerId;
        document.getElementById('nombreManagerCartera').textContent = nombre;
        document.getElementById('textoCartera').value = '';
        document.getElementById('previewCartera').textContent = '';
        document.getElementById('archivoCarteraExcel').value = '';
        cargaCarteraToken++;
        cargaCarteraActiva = false;
        document.getElementById('btnCargarCartera').style.display = '';
        document.getElementById('btnDetenerCarga').style.display = 'none';
        // Avisamos claramente si este manager ya tiene clientes: cargar una lista nueva
        // SIEMPRE reemplaza la cartera actual completa (no se suma a lo que ya habia).
        const yaTiene = estado.clientes.filter(c => c.managerId === managerId).length;
        const aviso = document.getElementById('avisoCarteraExistente');
        if (aviso) {
                    if (yaTiene > 0) {
                                aviso.style.display = '';
                                aviso.textContent = `⚠️ ${nombre} ya tiene ${yaTiene} cliente${yaTiene === 1 ? '' : 's'} cargado${yaTiene === 1 ? '' : 's'}. Al cargar la lista nueva, esa cartera actual sera REEMPLAZADA por completo (no se suma).`;
                    } else {
                                aviso.style.display = 'none';
                    }
        }
        mostrarModal('modalCartera');
}

function cerrarModalCartera() {
        cargaCarteraToken++;
        cargaCarteraActiva = false;
        cerrarModal('modalCartera');
}

function detenerCargaCartera() {
        cargaCarteraToken++;
        cargaCarteraActiva = false;
        document.getElementById('previewCartera').textContent = 'Carga detenida. No se guardo nada todavia.';
        document.getElementById('btnCargarCartera').style.display = '';
        document.getElementById('btnDetenerCarga').style.display = 'none';
}

// ============================================================
// FONDO PERSONALIZADO POR OFICINA
// ============================================================
// El admin puede subir una imagen de fondo para cada manager de oficina. Esa imagen se
// aplica automaticamente cuando ESE manager, o cualquiera de sus sub-managers, abre su
// propio link (nunca afecta el panel del admin ni a otras oficinas). La imagen se guarda
// en un almacen aparte del store principal (ver netlify/functions/imagen-fondo.js); en el
// manager solo se guarda "fondoVersion" (un numero) para saber si tiene imagen o no, y
// para forzar que el navegador siempre pida la version mas nueva.
let managerFondoActual = null;

function abrirModalFondo(managerId, nombre) {
        managerFondoActual = managerId;
        const m = estado.managers.find(x => x.id === managerId);
        document.getElementById('nombreManagerFondo').textContent = nombre;
        document.getElementById('archivoFondo').value = '';
        const preview = document.getElementById('previewFondo');
        const btnQuitar = document.getElementById('btnQuitarFondo');
        if (m && m.fondoVersion) {
                    preview.innerHTML = `<img src="/api/imagen-fondo?manager=${managerId}&v=${m.fondoVersion}" style="max-width:100%;max-height:160px;border-radius:10px;display:block;margin-top:8px;">`;
                    btnQuitar.style.display = '';
        } else {
                    preview.innerHTML = `<p class="texto-suave" style="margin-top:8px;">Esta oficina todavía no tiene una imagen de fondo personalizada.</p>`;
                    btnQuitar.style.display = 'none';
        }
        mostrarModal('modalFondo');
}

function cerrarModalFondo() {
        cerrarModal('modalFondo');
}

// Convierte el archivo elegido a base64 y lo manda al servidor. La imagen queda asociada
// al id del manager de oficina; luego, cuando ese manager (o alguien de su equipo) abre su
// link, se aplica automaticamente como fondo de su pantalla (ver aplicarFondoPersonalizado).
async function subirFondoOficina() {
        if (!managerFondoActual) return;
        const input = document.getElementById('archivoFondo');
        const archivo = input.files[0];
        if (!archivo) { alert('Elige primero una imagen.'); return; }
        if (archivo.size > 6 * 1024 * 1024) { alert('La imagen es muy pesada (mas de 6MB). Usa una mas liviana.'); return; }

        const btn = document.getElementById('btnGuardarFondo');
        btn.disabled = true;
        btn.textContent = 'Subiendo...';
        try {
                    const base64 = await new Promise((resolve, reject) => {
                                const lector = new FileReader();
                                lector.onload = () => resolve(lector.result.split(',')[1]);
                                lector.onerror = reject;
                                lector.readAsDataURL(archivo);
                    });
                    const r = await fetch(`/api/imagen-fondo?manager=${managerFondoActual}`, {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ base64, contentType: archivo.type || 'image/jpeg' })
                    });
                    if (!r.ok) { alert('No se pudo subir la imagen, intenta de nuevo.'); return; }

                    const managerId = managerFondoActual;
                    const ok = await actualizarEstado((est) => {
                                const mm = est.managers.find(x => x.id === managerId);
                                // Usamos la hora exacta como numero de version (en vez de sumar 1 al valor
                                // anterior) para que sea seguro repetir esta operacion: si actualizarEstado
                                // reintenta por una falsa alarma de verificacion, cada intento vuelve a poner
                                // un numero valido y mas nuevo, en lugar de ir sumando de mas cada vez.
                                if (mm) mm.fondoVersion = Date.now();
                    });
                    if (!ok) { alert('La imagen se subio pero no se pudo guardar la referencia, intenta de nuevo.'); return; }

                    alert('Listo, la imagen de fondo fue guardada.');
                    cerrarModalFondo();
                    refrescarTrasCambioFondo(managerId);
        } catch (e) {
                    alert('No se pudo subir la imagen, revisa tu conexion e intenta de nuevo.');
        } finally {
                    btn.disabled = false;
                    btn.textContent = 'Guardar imagen';
        }
}

async function quitarFondoOficina() {
        if (!managerFondoActual) return;
        if (!confirm('¿Seguro que quieres quitar la imagen de fondo de esta oficina?')) return;
        const managerId = managerFondoActual;
        try {
                    await fetch(`/api/imagen-fondo?manager=${managerId}`, { method: 'DELETE' });
        } catch (e) { /* si falla el borrado del archivo, igual quitamos la referencia abajo */ }
        const ok = await actualizarEstado((est) => {
                    const mm = est.managers.find(x => x.id === managerId);
                    if (mm) mm.fondoVersion = null;
        });
        if (!ok) { alert('No se pudo guardar el cambio, intenta de nuevo.'); return; }
        cerrarModalFondo();
        refrescarTrasCambioFondo(managerId);
}

// ============================================================
// FONDO DE VIDEO POR OFICINA
// ============================================================
// A diferencia de la foto, el video NUNCA pasa por nuestro servidor: aqui solo se guarda
// la direccion web (URL) de un video que el admin (o el propio manager de oficina) ya subio
// a otro lugar (por ejemplo, subido dentro de esta misma app como archivo, o a un servicio
// como Cloudinary). El navegador lo reproduce directo desde esa direccion. Por eso no hay
// limite de tamaño como con las fotos (que si pasan por nuestro servidor y estan limitadas
// a unos pocos MB).
let managerFondoVideoActual = null;

function abrirModalFondoVideo(managerId, nombre) {
        managerFondoVideoActual = managerId;
        const m = estado.managers.find(x => x.id === managerId);
        document.getElementById('nombreManagerFondoVideo').textContent = nombre;
        const input = document.getElementById('urlFondoVideo');
        input.value = (m && m.fondoVideoUrl) || '';
        const btnQuitar = document.getElementById('btnQuitarFondoVideo');
        btnQuitar.style.display = (m && m.fondoVideoUrl) ? '' : 'none';
        mostrarModal('modalFondoVideo');
}

function cerrarModalFondoVideo() {
        cerrarModal('modalFondoVideo');
}

async function guardarFondoVideo() {
        if (!managerFondoVideoActual) return;
        const input = document.getElementById('urlFondoVideo');
        const url = input.value.trim();
        if (!url) { alert('Pega primero el link del video.'); return; }
        try { new URL(url); } catch (e) { alert('Ese link no parece valido. Debe empezar con https://'); return; }

        const managerId = managerFondoVideoActual;
        const btn = document.getElementById('btnGuardarFondoVideo');
        btn.disabled = true;
        btn.textContent = 'Guardando...';
        try {
                    const ok = await actualizarEstado((est) => {
                                const mm = est.managers.find(x => x.id === managerId);
                                if (mm) mm.fondoVideoUrl = url;
                    });
                    if (!ok) { alert('No se pudo guardar el cambio, intenta de nuevo.'); return; }
                    alert('Listo, el video de fondo fue guardado.');
                    cerrarModalFondoVideo();
                    refrescarTrasCambioFondo(managerId);
        } finally {
                    btn.disabled = false;
                    btn.textContent = 'Guardar video';
        }
}

async function quitarFondoVideo() {
        if (!managerFondoVideoActual) return;
        if (!confirm('¿Seguro que quieres quitar el video de fondo de esta oficina?')) return;
        const managerId = managerFondoVideoActual;
        const ok = await actualizarEstado((est) => {
                    const mm = est.managers.find(x => x.id === managerId);
                    if (mm) mm.fondoVideoUrl = null;
        });
        if (!ok) { alert('No se pudo guardar el cambio, intenta de nuevo.'); return; }
        cerrarModalFondoVideo();
        refrescarTrasCambioFondo(managerId);
}

// Atajos para que un manager de oficina cambie SU PROPIO fondo (foto o video) desde su
// propia pantalla de saludo, sin necesitar que el administrador lo haga por el.
function abrirModalFondoPropio() {
        const m = estado.managers.find(x => x.id === managerActivoId);
        if (!m) return;
        abrirModalFondo(m.id, m.nombre);
}
function abrirModalFondoVideoPropio() {
        const m = estado.managers.find(x => x.id === managerActivoId);
        if (!m) return;
        abrirModalFondoVideo(m.id, m.nombre);
}
function abrirModalFondoAudioPropio() {
        const m = estado.managers.find(x => x.id === managerActivoId);
        if (!m) return;
        abrirModalFondoAudio(m.id, m.nombre);
}

// ============================================================
// SONIDO DE BIENVENIDA POR OFICINA
// ============================================================
// Igual que el video: solo guardamos la direccion web (URL) de un audio corto (unos 8
// segundos) que el admin (o el propio manager de oficina) ya subio a algun lado. No pasa
// por nuestro servidor, asi que no hay limite de tamaño real.
let managerFondoAudioActual = null;

function abrirModalFondoAudio(managerId, nombre) {
        managerFondoAudioActual = managerId;
        const m = estado.managers.find(x => x.id === managerId);
        document.getElementById('nombreManagerFondoAudio').textContent = nombre;
        const input = document.getElementById('urlFondoAudio');
        input.value = (m && m.fondoAudioUrl) || '';
        const btnQuitar = document.getElementById('btnQuitarFondoAudio');
        btnQuitar.style.display = (m && m.fondoAudioUrl) ? '' : 'none';
        mostrarModal('modalFondoAudio');
}

function cerrarModalFondoAudio() {
        cerrarModal('modalFondoAudio');
}

async function guardarFondoAudio() {
        if (!managerFondoAudioActual) return;
        const input = document.getElementById('urlFondoAudio');
        const url = input.value.trim();
        if (!url) { alert('Pega primero el link del audio.'); return; }
        try { new URL(url); } catch (e) { alert('Ese link no parece valido. Debe empezar con https://'); return; }

        const managerId = managerFondoAudioActual;
        const btn = document.getElementById('btnGuardarFondoAudio');
        btn.disabled = true;
        btn.textContent = 'Guardando...';
        try {
                    const ok = await actualizarEstado((est) => {
                                const mm = est.managers.find(x => x.id === managerId);
                                if (mm) mm.fondoAudioUrl = url;
                    });
                    if (!ok) { alert('No se pudo guardar el cambio, intenta de nuevo.'); return; }
                    alert('Listo, el audio de bienvenida fue guardado.');
                    cerrarModalFondoAudio();
                    refrescarTrasCambioFondo(managerId);
        } finally {
                    btn.disabled = false;
                    btn.textContent = 'Guardar audio';
        }
}

async function quitarFondoAudio() {
        if (!managerFondoAudioActual) return;
        if (!confirm('¿Seguro que quieres quitar el audio de bienvenida de esta oficina?')) return;
        const managerId = managerFondoAudioActual;
        const ok = await actualizarEstado((est) => {
                    const mm = est.managers.find(x => x.id === managerId);
                    if (mm) mm.fondoAudioUrl = null;
        });
        if (!ok) { alert('No se pudo guardar el cambio, intenta de nuevo.'); return; }
        cerrarModalFondoAudio();
        refrescarTrasCambioFondo(managerId);
}

// Recuerda para cuales managers ya sonó el audio de bienvenida EN ESTA VISITA (esta pestaña
// abierta), para no repetirlo cada vez que se refresca la pantalla de saludo (por ejemplo
// justo despues de cambiar el fondo desde el mismo boton de "Mi equipo").
const audiosBienvenidaYaSonaron = new Set();
// Managers para los que ya dejamos un "oyente" de clic/toque esperando poder reproducir el
// audio: evita duplicar el audio y los oyentes si prepararSaludo() se llama varias veces
// (por ejemplo, si el manager cambia su fondo mientras sigue en la misma pantalla).
const audiosBienvenidaEnProgreso = new Set();

// Intenta reproducir el audio de bienvenida de la oficina del manager (si tiene uno
// configurado). Los navegadores bloquean por seguridad el sonido automatico si la persona
// no interactuo antes con la pagina, asi que si el intento automatico falla, dejamos un
// "oyente" invisible (sin ningun boton) que reintenta reproducir el audio en CADA toque o
// clic en cualquier parte de la pantalla, hasta que uno de esos intentos funcione de verdad
// (antes solo se intentaba una vez con el primer toque, y si ese primer intento tambien
// fallaba por cualquier motivo, ya no se volvia a intentar).
function reproducirAudioBienvenida(manager) {
        const oficina = oficinaDe(manager);
        if (!oficina || !oficina.fondoAudioUrl) return;
        if (audiosBienvenidaYaSonaron.has(manager.id)) return;
        if (audiosBienvenidaEnProgreso.has(manager.id)) return;
        audiosBienvenidaEnProgreso.add(manager.id);

        const audio = new Audio(oficina.fondoAudioUrl);
        // Volumen mas bajo que antes, para que suene de fondo sin tapar la voz ni
        // sobresaltar al cliente (100% sonaba muy fuerte).
        audio.volume = 0.35;
        // Confirmamos que el audio esta sonando de verdad (no solo que se llamo play(), que
        // puede quedar pendiente o fallar en silencio) antes de cortarlo a los 4 segundos y
        // de marcarlo como "ya sono", para no bloquear reintentos por error.
        let seEstaReproduciendo = false;
        audio.addEventListener('playing', () => {
                    if (seEstaReproduciendo) return;
                    seEstaReproduciendo = true;
                    audiosBienvenidaYaSonaron.add(manager.id);
                    audiosBienvenidaEnProgreso.delete(manager.id);
                    document.removeEventListener('click', intentarConGesto);
                    document.removeEventListener('touchstart', intentarConGesto);
                    document.removeEventListener('keydown', intentarConGesto);
                    // Lo cortamos a los 4 segundos (antes eran 8), sin importar cuanto dure
                    // el archivo subido, para que sea un saludo cortito y no un sonido de
                    // fondo largo.
                    setTimeout(() => { audio.pause(); }, 4000);
        });

        const intentarConGesto = () => { audio.play().catch(() => {}); };

        // Primer intento automatico, sin esperar ningun toque (funciona en algunos casos,
        // por ejemplo en computadoras donde ya se navego antes por el sitio).
        audio.play().catch(() => {});

        // Y si eso fue bloqueado, reintentamos en cada toque/clic/tecla siguiente, las veces
        // que haga falta, hasta que uno de esos intentos si logre sonar.
        document.addEventListener('click', intentarConGesto);
        document.addEventListener('touchstart', intentarConGesto);
        document.addEventListener('keydown', intentarConGesto);
}

// Encuentra la "oficina" (manager con esOficina=true) a la que pertenece un manager: el
// mismo si el es la oficina, o su supervisor si es un sub-manager. Sirve para saber de
// donde sacar el fondo personalizado a aplicar.
function oficinaDe(manager) {
        if (!manager) return null;
        // Sube por la cadena de supervisores (por si hay varios niveles) hasta
        // encontrar a quien tenga marcado "Es oficina". "vistos" evita que un dato
        // mal asignado (un ciclo) deje esto pensando para siempre.
        let actual = manager;
        const vistos = new Set();
        while (actual) {
                if (actual.esOficina) return actual;
                if (vistos.has(actual.id)) return null;
                vistos.add(actual.id);
                if (!actual.supervisorId) return null;
                actual = estado.managers.find(x => x.id === actual.supervisorId) || null;
        }
        return null;
}

// Despues de cambiar el fondo (foto o video) de una oficina, refresca la pantalla que este
// abierta en ese momento: el panel del administrador, "Mi equipo", o la propia pantalla de
// saludo del manager de oficina (para que vea el cambio de inmediato, sin recargar la
// pagina). Asi este boton funciona igual de bien sea el admin o el propio manager quien lo use.
function refrescarTrasCambioFondo(managerId) {
        if (document.getElementById('pantallaAdmin').classList.contains('activa')) renderPanelAdmin();
        if (oficinaActivaId && document.getElementById('pantallaEquipo').classList.contains('activa')) verEquipo(oficinaActivaId, origenEquipo);
        if (document.getElementById('pantallaSaludo').classList.contains('activa') && managerActivoId === managerId) {
                    const m = estado.managers.find(x => x.id === managerActivoId);
                    if (m) prepararSaludo(m);
        }
}

// Aplica (o quita) el fondo personalizado de la oficina del manager que acaba de abrir su
// link. Se llama SOLO desde prepararSaludo(), que a su vez solo se llama cuando alguien
// entra con un link de manager (?manager=...) — el panel del admin nunca pasa por aqui,
// asi que la vista del admin nunca se ve afectada. Si la oficina tiene video Y foto a la
// vez, el video tiene prioridad (se ve mas completo); si no tiene ninguno, se deja el fondo
// de siempre.
function aplicarFondoPersonalizado(manager) {
        document.body.classList.remove('fondo-personalizado-activo', 'fondo-video-activo');
        const videoExistente = document.getElementById('fondoVideoPersonalizado');
        if (videoExistente) videoExistente.remove();

        const oficina = oficinaDe(manager);

        // Marcas de texto animado tipo "TEAM FENIX" / "LA RUTA DEL TIBURON": pedidos
        // especificos por oficina, solo visibles para esa oficina y su equipo (sub-managers
        // que dependen de ella). Por eso el ID de la oficina esta fijo aqui en vez de ser
        // configurable como el fondo/video/audio, que si aplican a cualquier oficina.
        const MARCAS_POR_OFICINA = {
                    '97e4ragu': 'marcaTeamFenix',      // Omar Aliaga -> "TEAM FENIX"
                    '39rv91lt': 'marcaRutaTiburon',     // Carlos Buenaventura -> "LA RUTA DEL TIBURON"
                    'n7cnwvh0': 'marcaLotusTeam',       // Juliany Marin -> "LOTUS TEAM"
        };
        Object.values(MARCAS_POR_OFICINA).forEach((idElemento) => {
                    const el = document.getElementById(idElemento);
                    if (el) el.style.display = 'none';
        });
        if (oficina && MARCAS_POR_OFICINA[oficina.id]) {
                    const el = document.getElementById(MARCAS_POR_OFICINA[oficina.id]);
                    if (el) el.style.display = '';
        }

        if (oficina && oficina.fondoVideoUrl) {
                    const video = document.createElement('video');
                    video.id = 'fondoVideoPersonalizado';
                    video.src = oficina.fondoVideoUrl;
                    video.autoplay = true;
                    video.muted = true;
                    video.loop = true;
                    video.playsInline = true;
                    document.body.insertBefore(video, document.body.firstChild);
                    document.body.classList.add('fondo-video-activo');
                    return;
        }

        if (oficina && oficina.fondoVersion) {
                    const url = `/api/imagen-fondo?manager=${oficina.id}&v=${oficina.fondoVersion}`;
                    document.body.style.setProperty('--fondo-personalizado', `url("${url}")`);
                    document.body.classList.add('fondo-personalizado-activo');
        }
}

// Convierte una direccion de texto en coordenadas (lat/lng).
// Primero intenta con el geocodificador del Census Bureau de EE.UU. (gratis, sin limite,
// hecho especificamente para direcciones de EE.UU.). Si no encuentra la direccion, usa
// Nominatim como respaldo (con la pausa que exige su politica de uso).
async function geocodificarCensus(direccion) {
        try {
                    const url = `/api/geocode?direccion=${encodeURIComponent(direccion)}`;
                    const r = await fetch(url);
                    const data = await r.json();
                    if (data && data.lat != null && data.lng != null) {
                                    return { lat: data.lat, lng: data.lng };
                    }
        } catch (e) { console.error('Geocodificacion Census fallo', e); }
        return null;
}

async function geocodificarNominatim(direccion) {
    try {
          const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=1&countrycodes=${PAIS_GEOCODIFICACION}&q=${encodeURIComponent(direccion)}`;
          const r = await fetch(url, { headers: { 'Accept-Language': 'es' } });
          const data = await r.json();
          const resultado = data && data[0];
          if (resultado && resultado.address && resultado.address.country_code === PAIS_GEOCODIFICACION) {
                  return { lat: parseFloat(resultado.lat), lng: parseFloat(resultado.lon) };
          }
    } catch (e) { console.error('Geocodificacion Nominatim fallo', e); }
    return null;
}

// Tercer y ultimo intento, con Google Maps (mas caro, por eso va al final: solo
// se usa cuando las dos opciones gratuitas de arriba, Census y Nominatim, ya
// fallaron). La llave de Google nunca esta en este archivo (que cualquiera
// puede ver) — vive escondida en el servidor, dentro de geocode-google.js.
async function geocodificarGoogle(direccion) {
    try {
        const url = `/api/geocode-google?direccion=${encodeURIComponent(direccion)}`;
        const r = await fetch(url);
        const data = await r.json();
        if (data && data.lat != null && data.lng != null) {
            return { lat: data.lat, lng: data.lng };
        }
    } catch (e) { console.error('Geocodificacion Google fallo', e); }
    return null;
}

async function geocodificar(direccion) {
    const censo = await geocodificarCensus(direccion);
    if (censo) return censo;
    await esperar(1100);
    const nominatim = await geocodificarNominatim(direccion);
    if (nominatim) return nominatim;
    return await geocodificarGoogle(direccion);
}

function normalizarTexto(s) {
    return String(s || '').toLowerCase().replace(/á/g,'a').replace(/é/g,'e').replace(/í/g,'i').replace(/ó/g,'o').replace(/ú/g,'u').replace(/ñ/g,'n').trim();
}

// Lee un archivo Excel/CSV y devuelve filas [codigo, nombre, direccionCompleta].
// Detecta automaticamente en que columna esta el Nombre y la Direccion buscando
// esas palabras en la fila de encabezados, sin importar cuantas columnas haya antes
// (Numero de parada, Codigo, etc.) ni en que orden vengan.
function leerExcel(archivo) {
        return new Promise((resolve, reject) => {
                    const lector = new FileReader();
                    lector.onload = (e) => {
                                    try {
                                                        const wb = XLSX.read(e.target.result, { type: 'array' });
                                                        const hoja = wb.Sheets[wb.SheetNames[0]];
                                                        const filas = XLSX.utils.sheet_to_json(hoja, { header: 1 });

                                                        let colNombre = -1, colDireccion = -1, colCodigo = -1, colCiudad = -1, filaInicio = 0;
                                                        for (let f = 0; f < Math.min(filas.length, 5); f++) {
                                                                                const fila = filas[f] || [];
                                                                                const nIdx = fila.findIndex(v => normalizarTexto(v).includes('nombre'));
                                                                                const dIdx = fila.findIndex(v => normalizarTexto(v).includes('direcc'));
                                                                                if (nIdx !== -1 && dIdx !== -1) {
                                                                                                            colNombre = nIdx;
                                                                                                            colDireccion = dIdx;
                                                                                                            colCodigo = fila.findIndex(v => normalizarTexto(v).includes('codigo'));
                                                                                                            colCiudad = fila.findIndex(v => normalizarTexto(v).includes('ciudad') || normalizarTexto(v).includes('estado') || normalizarTexto(v).includes('zip') || normalizarTexto(v).includes('city') || normalizarTexto(v).includes('state'));
                                                                                                            filaInicio = f + 1;
                                                                                                            break;
                                                                                    }
                                                        }

                                                        let resultado;
                                                        if (colNombre !== -1) {
                                                                                resultado = filas.slice(filaInicio)
                                                                                    .filter(f => f[colNombre] && f[colDireccion])
                                                                                    .map(f => {
                                                                                                            const direccionBase = String(f[colDireccion]).trim();
                                                                                                            const ciudadTexto = colCiudad !== -1 && f[colCiudad] ? String(f[colCiudad]).trim() : '';
                                                                                                            // Algunos Excel ya traen la ciudad/estado/zip pegados dentro de la
                                                                                                            // misma columna de Direccion (ej: "Calle, Graham, NC 12345") Y ADEMAS
                                                                                                            // tienen una columna aparte con el estado o la ciudad repetidos. Si
                                                                                                            // pegaramos esa columna de nuevo, la direccion quedaba duplicada
                                                                                                            // ("...NC 12345, NC"), lo que confundia al navegador GPS. Por eso
                                                                                                            // solo la pegamos si todavia no aparece dentro de la Direccion.
                                                                                                            const escapado = ciudadTexto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                                                                                                            const yaIncluida = ciudadTexto && new RegExp(`(^|[,\\s])${escapado}([,\\s]|$)`, 'i').test(direccionBase);
                                                                                                            const direccionFinal = ciudadTexto && !yaIncluida ? `${direccionBase}, ${ciudadTexto}` : direccionBase;
                                                                                                            return [
                                                                                                                                    colCodigo !== -1 && f[colCodigo] ? String(f[colCodigo]).trim() : '',
                                                                                                                                    String(f[colNombre]).trim(),
                                                                                                                                    direccionFinal
                                                                                                            ];
                                                                                    });
                                                        } else {
                                                                                let inicio = 0;
                                                                                if (filas[0] && String(filas[0][0]).toLowerCase().includes('nombre')) inicio = 1;
                                                                                resultado = filas.slice(inicio)
                                                                                    .filter(f => f[0] && f[1])
                                                                                    .map(f => ['', String(f[0]).trim(), f[2] ? `${String(f[1]).trim()}, ${String(f[2]).trim()}` : String(f[1]).trim()]);
                                                        }
                                                        resolve(resultado);
                                    } catch (err) { reject(err); }
                    };
                    lector.onerror = reject;
                    lector.readAsArrayBuffer(archivo);
        });
}

async function cargarCartera() {
        if (cargaCarteraActiva) return;
        const archivo = document.getElementById('archivoCarteraExcel').files[0];
        const texto = document.getElementById('textoCartera').value.trim();
        const preview = document.getElementById('previewCartera');

        let filas = [];
        if (archivo) {
                    preview.textContent = 'Leyendo el Excel...';
                    filas = await leerExcel(archivo);
        } else if (texto) {
                    filas = texto.split('\n').map(l => l.trim()).filter(Boolean)
                        .map(linea => {
                                            const partes = linea.split(',').map(p => p.trim());
                                            const nombre = partes[0] || '';
                                            const direccion = partes[1] || '';
                                            const resto = partes.slice(2).join(', ');
                                            return ['', nombre, resto ? `${direccion}, ${resto}` : direccion];
                        });
        } else {
                    return;
        }

        const miToken = ++cargaCarteraToken;
        const managerDestino = managerCarteraActual;
        cargaCarteraActiva = true;
        document.getElementById('btnCargarCartera').style.display = 'none';
        document.getElementById('btnDetenerCarga').style.display = '';

        const sinUbicar = [];
        const nuevosClientes = [];

        for (let i = 0; i < filas.length; i++) {
                    if (miToken !== cargaCarteraToken) { cargaCarteraActiva = false; return; }
                    const [codigo, nombre, direccionCompleta] = filas[i];
                    if (!nombre || !direccionCompleta) continue;
                    preview.textContent = `Ubicando direccion ${i + 1} de ${filas.length}: ${nombre}...`;
                    const coords = await geocodificar(direccionCompleta);
                    if (miToken !== cargaCarteraToken) { cargaCarteraActiva = false; return; }
                    if (!coords) sinUbicar.push(nombre);
                    nuevosClientes.push({
                                    id: uid(),
                                    managerId: managerDestino,
                                    codigo,
                                    nombre,
                                    direccion: direccionCompleta,
                                    telefono: '',
                                    observaciones: '',
                                    lat: coords ? coords.lat : null,
                                    lng: coords ? coords.lng : null,
                                    estatus: 'pendiente',
                                    citaFecha: '', citaHora: '', citaTelefono: '', citaObservaciones: '',
                                    horaLlegada: null,                    fechaCarga: new Date().toISOString()
                    });
        }

        if (miToken !== cargaCarteraToken) { cargaCarteraActiva = false; return; }

        // Bloqueamos este manager mientras se guarda la lista nueva, para que no se pueda
        // borrar su cartera al mismo tiempo desde otra pantalla/pestaña (evita el choque
        // que hacia reaparecer clientes ya borrados).
        bloquearManager(managerDestino);
        // "Cargar cartera" SIEMPRE reemplaza lo que ese manager ya tenia: en el mismo
        // guardado se quita su lista anterior y se mete la lista nueva. Antes esto solo
        // agregaba clientes encima de los que ya hubiera, y si no se usaba "Borrar" a mano
        // justo antes (o esa lista errada nunca se borraba), la cartera vieja se quedaba
        // mezclada para siempre con la nueva. Al hacerlo todo en un solo paso, ya no hay
        // forma de que conviva lo viejo con lo nuevo.
        // El chequeo "if (!existe) push" se mantiene por si actualizarEstado reintenta
        // (verificacion lenta): evita que la MISMA lista nueva se duplique en el reintento.
        await actualizarEstado((est) => {
                    est.clientes = est.clientes.filter(c => c.managerId !== managerDestino);
                    const idsExistentes = new Set(est.clientes.map(c => c.id));
                    nuevosClientes.forEach(c => { if (!idsExistentes.has(c.id)) est.clientes.push(c); });
        });
        desbloquearManager(managerDestino);

        cargaCarteraActiva = false;
        document.getElementById('btnCargarCartera').style.display = '';
        document.getElementById('btnDetenerCarga').style.display = 'none';

        if (sinUbicar.length > 0) {
                    preview.textContent = `Se cargaron ${filas.length} clientes. ${sinUbicar.length} no se pudieron ubicar en el mapa (revisa calle, ciudad y estado): ${sinUbicar.join(', ')}.`;
        } else {
                    preview.textContent = `Listo, se ubicaron correctamente los ${filas.length} clientes.`;
        }
        renderPanelAdmin();
        if (sinUbicar.length === 0) {
                    setTimeout(() => cerrarModal('modalCartera'), 900);
        }
}

// ============================================================
// GRAFICOS 3D PARA LOS REPORTES DE EXCEL
// ============================================================
// Aclaracion tecnica: Excel no permite insertar "graficos nativos editables" desde el
// navegador con las librerias gratuitas que tenemos disponibles (eso es una funcion de
// pago). En su lugar, dibujamos el grafico 3D nosotros mismos como una imagen (con un
// <canvas>, el mismo truco que usan las apps para hacer capturas) y esa imagen se inserta
// dentro de la hoja de Excel. Se ve igual de bien, solo que no se puede "editar" el
// grafico dentro de Excel como si fuera una tabla dinamica.

// Aclara u oscurece un color hexadecimal (#RRGGBB). porcentaje positivo = mas claro,
// negativo = mas oscuro. Se usa para simular las caras de arriba/lado de cada barra 3D.
function sombrearColor(hex, porcentaje) {
    const num = parseInt(hex.replace('#', ''), 16);
    let r = (num >> 16) + Math.round(255 * (porcentaje / 100));
    let g = ((num >> 8) & 0x00FF) + Math.round(255 * (porcentaje / 100));
    let b = (num & 0x0000FF) + Math.round(255 * (porcentaje / 100));
    r = Math.max(0, Math.min(255, r));
    g = Math.max(0, Math.min(255, g));
    b = Math.max(0, Math.min(255, b));
    return '#' + (0x1000000 + r * 0x10000 + g * 0x100 + b).toString(16).slice(1);
}

// Dibuja un grafico de barras 3D (isometrico) con los 4 numeros de siempre: gestionados,
// por gestionar, citas y retirados. Devuelve una imagen PNG en base64 lista para insertar
// en Excel. "datos" es un arreglo de { etiqueta, valor, color }.
function dibujarGrafico3D(datos, titulo) {
    const ancho = 560, alto = 340;
    const canvas = document.createElement('canvas');
    canvas.width = ancho; canvas.height = alto;
    const ctx = canvas.getContext('2d');

    // Fondo blanco (para que se vea bien insertado sobre las celdas de Excel)
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, ancho, alto);

    // Titulo
    ctx.fillStyle = '#1E293B';
    ctx.font = 'bold 20px Arial';
    ctx.textAlign = 'center';
    ctx.fillText(titulo, ancho / 2, 34);

    const depth = 22; // que tan "profunda" se ve cada barra
    const margenInferior = 54;
    const margenSuperior = 60;
    const baseY = alto - margenInferior;
    const maxValor = Math.max(1, ...datos.map(d => d.valor));
    const altoMaxBarra = baseY - margenSuperior - depth;

    const anchoBarra = 78;
    const espacio = (ancho - depth - datos.length * anchoBarra) / (datos.length + 1);

    datos.forEach((d, i) => {
        const x0 = espacio + i * (anchoBarra + espacio);
        const h = Math.max(2, (d.valor / maxValor) * altoMaxBarra);
        const yTop = baseY - h;

        const colorFrente = d.color;
        const colorArriba = sombrearColor(d.color, 28);
        const colorLado = sombrearColor(d.color, -18);

        // Cara lateral (derecha)
        ctx.fillStyle = colorLado;
        ctx.beginPath();
        ctx.moveTo(x0 + anchoBarra, yTop);
        ctx.lineTo(x0 + anchoBarra + depth, yTop - depth);
        ctx.lineTo(x0 + anchoBarra + depth, baseY - depth);
        ctx.lineTo(x0 + anchoBarra, baseY);
        ctx.closePath();
        ctx.fill();

        // Cara de arriba
        ctx.fillStyle = colorArriba;
        ctx.beginPath();
        ctx.moveTo(x0, yTop);
        ctx.lineTo(x0 + depth, yTop - depth);
        ctx.lineTo(x0 + anchoBarra + depth, yTop - depth);
        ctx.lineTo(x0 + anchoBarra, yTop);
        ctx.closePath();
        ctx.fill();

        // Cara frontal
        ctx.fillStyle = colorFrente;
        ctx.fillRect(x0, yTop, anchoBarra, h);

        // Numero arriba de la barra
        ctx.fillStyle = '#1E293B';
        ctx.font = 'bold 17px Arial';
        ctx.textAlign = 'center';
        ctx.fillText(String(d.valor), x0 + anchoBarra / 2 + depth / 2, yTop - depth - 8);

        // Etiqueta abajo
        ctx.fillStyle = '#475569';
        ctx.font = '12px Arial';
        const palabras = d.etiqueta.split(' ');
        if (palabras.length > 1 && d.etiqueta.length > 12) {
            ctx.fillText(palabras.slice(0, Math.ceil(palabras.length / 2)).join(' '), x0 + anchoBarra / 2, baseY + 18);
            ctx.fillText(palabras.slice(Math.ceil(palabras.length / 2)).join(' '), x0 + anchoBarra / 2, baseY + 33);
        } else {
            ctx.fillText(d.etiqueta, x0 + anchoBarra / 2, baseY + 18);
        }
    });

    // Linea base
    ctx.strokeStyle = '#CBD5E1';
    ctx.beginPath();
    ctx.moveTo(0, baseY + 1);
    ctx.lineTo(ancho, baseY + 1);
    ctx.stroke();

    return canvas.toDataURL('image/png');
}

// Arma los 4 datos de siempre (gestionados/por gestionar/citas/retirados) en el formato
// que espera dibujarGrafico3D, usando los mismos colores que la dona de la app.
function datosGraficoDeClientes(clientes) {
    const { porGestionar, enSeguimiento, citas, retirados } = contarGestion(clientes);
    return [
        { etiqueta: 'Por gestionar', valor: porGestionar, color: '#8A8F98' },
        { etiqueta: 'En seguimiento', valor: enSeguimiento, color: '#7C5CFF' },
        { etiqueta: 'Citas', valor: citas, color: '#FFB020' },
        { etiqueta: 'Retirados', valor: retirados, color: '#EF4444' }
    ];
}

// Convierte el grafico 3D (la misma imagen que se usa en el Excel) en un <img> listo
// para mostrar dentro de la app, no solo para exportar.
function graficoImgHTML(clientes, titulo) {
    const dataUrl = dibujarGrafico3D(datosGraficoDeClientes(clientes), titulo);
    return `<img src="${dataUrl}" alt="Grafico 3D ${titulo}" style="width:100%;max-width:560px;display:block;margin:10px auto 0;border-radius:12px;box-shadow:0 2px 10px rgba(30,41,59,0.15);">`;
}

// Muestra u oculta el grafico 3D de un manager o de un grupo completo, justo debajo del
// boton que se toco. Al tocar el mismo boton de nuevo, se oculta (para no dejar la
// pantalla muy larga si hay muchos managers). "modo" puede ser:
//  - 'individual': un solo manager (managerId indica cual)
//  - 'admin': todos los managers del negocio (vista del administrador)
//  - 'equipo': todos los sub-managers de la oficina que se esta viendo en "Mi equipo"
function toggleGrafico3D(btn, contenedorId, managerId, modo) {
    const cont = document.getElementById(contenedorId);
    if (!cont) return;
    if (cont.innerHTML) {
        cont.innerHTML = '';
        btn.textContent = '📊 Ver estadísticas 3D';
        return;
    }
    let clientes, titulo;
    if (modo === 'admin') {
        clientes = estado.clientes;
        titulo = 'Todos los managers';
    } else if (modo === 'equipo') {
        const idsSubs = subordinadosRecursivos(oficinaActivaId).map(m => m.id);
        clientes = estado.clientes.filter(c => idsSubs.includes(c.managerId));
        titulo = 'Mi equipo';
    } else {
        const m = estado.managers.find(x => x.id === managerId);
        clientes = estado.clientes.filter(c => c.managerId === managerId);
        titulo = m ? m.nombre : 'Manager';
    }
    cont.innerHTML = clientes.length > 0
        ? graficoImgHTML(clientes, titulo)
        : `<p class="texto-suave" style="margin:6px 0 0;">Todavia no hay clientes cargados para mostrar estadisticas.</p>`;
    btn.textContent = '📊 Ocultar estadísticas 3D';
}

// ============================================================
// CILINDRO 3D GIRATORIO DE AVANCE (Three.js)
// ============================================================
// Esto es DISTINTO del grafico de barras de arriba (graficoImgHTML): aquel es una imagen
// fija dibujada con canvas 2D. Este cilindro es de verdad interactivo — gira solo todo el
// tiempo, esta hecho con la libreria Three.js (WebGL, mismo tipo de tecnologia que usan
// los videojuegos en el navegador) y su color cambia segun el semaforo del manager
// (calcularSemaforo: la MISMA logica de rojo/amarillo/verde que ya se usa en toda la app,
// no un porcentaje simple). Adentro del cilindro se ve un "relleno" que sube segun el
// avance, y al lado el texto con las cifras: asignadas, cuantas vas, cuantas te faltan.
//
// IMPORTANTE - por que existe un limite de cilindros abiertos a la vez:
// cada cilindro que se dibuja abre su propio "contexto WebGL" (como una ventanita 3D
// aparte adentro del navegador). Los celulares y navegadores solo dejan tener abiertos
// entre 8 y 16 contextos WebGL a la vez; si se abren mas de la cuenta, la pantalla se
// pone en blanco o el navegador empieza a cerrar los mas viejos sin avisar. Para evitar
// eso: (1) cada vez que cambias de pantalla, se cierran solos los cilindros de la
// pantalla anterior (ver mostrarPantalla), y (2) nunca se dejan mas de
// MAX_CILINDROS_3D_ACTIVOS abiertos; si se abre uno de mas, se cierra el mas viejo solo.
const MAX_CILINDROS_3D_ACTIVOS = 5;
const registroCilindros3D = new Map(); // contenedorId -> { renderer, animId, resizeObserver, marcarMuerto, limpiarExtra }

function destruirCilindro3D(contenedorId) {
    const reg = registroCilindros3D.get(contenedorId);
    if (!reg) return;
    if (reg.marcarMuerto) reg.marcarMuerto();
    if (reg.animId) cancelAnimationFrame(reg.animId);
    if (reg.resizeObserver) reg.resizeObserver.disconnect();
    if (reg.limpiarExtra) reg.limpiarExtra();
    try { reg.renderer.dispose(); reg.renderer.forceContextLoss && reg.renderer.forceContextLoss(); } catch (e) {}
    registroCilindros3D.delete(contenedorId);
}

// Cierra todos los cilindros 3D que NO pertenezcan a la pantalla indicada (id de
// pantalla, ej. 'pantallaSaludo'). Se llama automaticamente desde mostrarPantalla().
function destruirCilindros3DFueraDe(idPantallaActiva) {
    [...registroCilindros3D.keys()].forEach((contenedorId) => {
        const el = document.getElementById(contenedorId);
        const pantalla = el ? el.closest('.pantalla') : null;
        if (!pantalla || pantalla.id !== idPantallaActiva) destruirCilindro3D(contenedorId);
    });
}

// Cifras del cilindro: asignadas (total), vas (gestionados), te faltan (por gestionar),
// avance en %. Usa contarGestion, la misma cuenta que ya usa toda la app.
function statsCilindro(clientes) {
    const { total, gestionados, porGestionar } = contarGestion(clientes);
    const avance = total > 0 ? Math.round((gestionados / total) * 100) : 0;
    return { total, gestionados, porGestionar, avance };
}

const COLORES_SEMAFORO_3D = { verde: 0x22C55E, amarillo: 0xFFB020, rojo: 0xEF4444, gris: 0x94A3B8 };

// Crea (o reemplaza, si ya habia uno) un cilindro 3D giratorio dentro del elemento con id
// "contenedorId". Si "manager" viene, se usa calcularSemaforo (fecha limite vs ritmo real)
// para el color; si no hay un solo manager (vistas de grupo, como "Mi equipo" o "Todos los
// managers"), se usa el % de avance como aproximacion. "tituloOverride" reemplaza el nombre
// del manager en el texto para esos casos de grupo.
function crearCilindro3D(contenedorId, manager, clientes, tituloOverride) {
    const cont = document.getElementById(contenedorId);
    if (!cont) return;
    const yaExistia = registroCilindros3D.has(contenedorId);
    destruirCilindro3D(contenedorId);
    if (!yaExistia) {
        while (registroCilindros3D.size >= MAX_CILINDROS_3D_ACTIVOS) {
            const masViejo = registroCilindros3D.keys().next().value;
            destruirCilindro3D(masViejo);
        }
    }

    if (typeof THREE === 'undefined') {
        cont.innerHTML = `<p class="texto-suave" style="margin:6px 0 0;">No se pudo cargar el cilindro 3D (revisa tu conexion e intenta de nuevo).</p>`;
        return;
    }

    const { total, gestionados, porGestionar, avance } = statsCilindro(clientes);
    const { color, texto } = manager
        ? calcularSemaforo(manager, clientes)
        : { color: total === 0 ? 'gris' : (avance >= 80 ? 'verde' : avance >= 50 ? 'amarillo' : 'rojo'), texto: '' };
    const colorHex = COLORES_SEMAFORO_3D[color] || COLORES_SEMAFORO_3D.gris;
    const colorCss = '#' + colorHex.toString(16).padStart(6, '0');
    const titulo = tituloOverride || (manager ? manager.nombre : 'Equipo');

    cont.innerHTML = `<div class="cilindro3d-wrap">
        <div class="cilindro3d-canvas" id="${contenedorId}-canvas"></div>
        <div class="cilindro3d-info">
            <div class="cilindro3d-titulo">${titulo}</div>
            <div class="cilindro3d-avance" style="color:${colorCss};">${avance}%</div>
            <div class="cilindro3d-linea"><b>Asignadas:</b> ${total}</div>
            <div class="cilindro3d-linea"><b>Vas:</b> ${gestionados}</div>
            <div class="cilindro3d-linea"><b>Te faltan:</b> ${porGestionar}</div>
            ${texto ? `<div class="cilindro3d-linea cilindro3d-detalle">🚦 ${texto}</div>` : ''}
        </div>
    </div>`;

    const canvasHost = document.getElementById(`${contenedorId}-canvas`);
    const ancho = canvasHost.clientWidth || 200;
    const alto = 220;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(38, ancho / alto, 0.1, 100);
    camera.position.set(0, 1.1, 6.2);
    camera.lookAt(0, 0, 0);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setSize(ancho, alto);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    canvasHost.appendChild(renderer.domElement);

    const luz1 = new THREE.DirectionalLight(0xffffff, 1.1);
    luz1.position.set(3, 5, 4);
    scene.add(luz1);
    scene.add(new THREE.AmbientLight(0xffffff, 0.55));

    // Tanque exterior transparente (representa el 100%).
    const geoExterior = new THREE.CylinderGeometry(1.4, 1.4, 3.6, 40, 1, true);
    const matExterior = new THREE.MeshPhongMaterial({ color: 0xffffff, transparent: true, opacity: 0.12, side: THREE.DoubleSide });
    const tanque = new THREE.Mesh(geoExterior, matExterior);

    // Aros para que se vea como un tanque medidor con marcas.
    const aros = new THREE.Group();
    const arosGeos = [];
    for (let i = 0; i <= 4; i++) {
        const geoAro = new THREE.TorusGeometry(1.4, 0.012, 8, 40);
        const matAro = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.25 });
        const aro = new THREE.Mesh(geoAro, matAro);
        aro.rotation.x = Math.PI / 2;
        aro.position.y = -1.8 + i * 0.9;
        aros.add(aro);
        arosGeos.push(geoAro, matAro);
    }

    // Relleno interior solido, coloreado segun el semaforo: su altura representa el %
    // de avance, siempre pegado a la base del tanque (como un termometro).
    const alturaLlena = Math.max(0.05, (avance / 100) * 3.6);
    const geoInterior = new THREE.CylinderGeometry(1.28, 1.28, alturaLlena, 40);
    const matInterior = new THREE.MeshPhongMaterial({ color: colorHex, shininess: 60 });
    const relleno = new THREE.Mesh(geoInterior, matInterior);
    relleno.position.y = -1.8 + alturaLlena / 2;

    const grupo = new THREE.Group();
    grupo.add(tanque);
    grupo.add(aros);
    grupo.add(relleno);
    scene.add(grupo);

    let vivo = true;
    function animar() {
        if (!vivo) return;
        grupo.rotation.y += 0.012;
        renderer.render(scene, camera);
        reg.animId = requestAnimationFrame(animar);
    }

    const reg = {
        renderer,
        animId: 0,
        resizeObserver: null,
        marcarMuerto: () => { vivo = false; },
        limpiarExtra: () => {
            geoExterior.dispose(); matExterior.dispose();
            geoInterior.dispose(); matInterior.dispose();
            arosGeos.forEach(g => g.dispose && g.dispose());
        }
    };
    registroCilindros3D.set(contenedorId, reg);
    animar();

    // Si el contenedor cambia de ancho (por ejemplo al rotar el celular), reajustamos.
    if (window.ResizeObserver) {
        const ro = new ResizeObserver(() => {
            const w = canvasHost.clientWidth || ancho;
            renderer.setSize(w, alto);
            camera.aspect = w / alto;
            camera.updateProjectionMatrix();
        });
        ro.observe(canvasHost);
        reg.resizeObserver = ro;
    }
}

// Version en cilindro 3D interactivo del boton "Ver estadisticas 3D" de toda la vida.
// Mismos "modo" que toggleGrafico3D, para que sea facil de entender: 'individual' (un
// manager), 'admin' (todos los managers, vista del administrador), 'equipo' (todos los
// sub-managers de la oficina que se esta viendo en "Mi equipo").
function toggleCilindro3D(btn, contenedorId, managerId, modo) {
    const cont = document.getElementById(contenedorId);
    if (!cont) return;
    if (cont.innerHTML) {
        destruirCilindro3D(contenedorId);
        cont.innerHTML = '';
        btn.textContent = '🎯 Ver cilindro 3D';
        return;
    }
    let clientes, manager = null, titulo;
    if (modo === 'admin') {
        clientes = estado.clientes;
        titulo = 'Todos los managers';
    } else if (modo === 'equipo') {
        const idsSubs = subordinadosRecursivos(oficinaActivaId).map(m => m.id);
        clientes = estado.clientes.filter(c => idsSubs.includes(c.managerId));
        titulo = 'Mi equipo';
    } else {
        manager = estado.managers.find(x => x.id === managerId);
        clientes = estado.clientes.filter(c => c.managerId === managerId);
        titulo = manager ? manager.nombre : 'Manager';
    }
    if (clientes.length === 0) {
        cont.innerHTML = `<p class="texto-suave" style="margin:6px 0 0;">Todavia no hay clientes cargados para mostrar estadisticas.</p>`;
        btn.textContent = '🎯 Ocultar cilindro 3D';
        return;
    }
    crearCilindro3D(contenedorId, manager, clientes, titulo);
    btn.textContent = '🎯 Ocultar cilindro 3D';
}

// ============================================================
// TABLERO "MODO PANTALLA GRANDE" (para proyectar con el equipo)
// ============================================================
// Junta TODAS las metricas (avance, semaforo, ritmo, efectividad, tiempo de respuesta,
// no atendio, ranking, dia de la semana y curva historica) en una sola pantalla grande
// y con graficos interactivos (Chart.js), pensada para abrirse en una tele o proyector
// durante una reunion de equipo. Se puede abrir desde "Mi equipo" (ya scoped a la
// oficina de quien la abre) o desde el Panel Admin (con selector para elegir oficina,
// o ver "todos" los managers juntos).
let tableroOficinaId = null; // id de oficina que se esta viendo, o null = "todos"
let tableroOrigen = 'equipo'; // 'equipo' o 'admin', para saber a donde volver
let tableroChartSemana = null;
let tableroChartHistorial = null;

async function abrirTablero(oficinaId, origen) {
    tableroOficinaId = oficinaId || null;
    tableroOrigen = origen || 'equipo';

    const selector = document.getElementById('tableroSelectorOficina');
    if (tableroOrigen === 'admin') {
        // Solo el admin puede cambiar de oficina desde el mismo tablero; el manager de
        // oficina siempre ve nada mas la suya, asi que no necesita el selector.
        const oficinas = estado.managers.filter(m => tieneEquipo(m.id));
        selector.innerHTML = `<option value="">Todos los managers</option>` +
            oficinas.map(o => `<option value="${o.id}" ${o.id === tableroOficinaId ? 'selected' : ''}>${o.nombre}</option>`).join('');
        selector.style.display = '';
    } else {
        selector.style.display = 'none';
    }

    mostrarPantalla('pantallaTablero');
    await renderTablero();
}

function cambiarOficinaTablero(valor) {
    tableroOficinaId = valor || null;
    renderTablero();
}

function volverDeTablero() {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    if (tableroChartSemana) { tableroChartSemana.destroy(); tableroChartSemana = null; }
    if (tableroChartHistorial) { tableroChartHistorial.destroy(); tableroChartHistorial = null; }
    if (tableroOrigen === 'admin') {
        renderPanelAdmin();
        mostrarPantalla('pantallaAdmin');
    } else {
        mostrarPantalla('pantallaEquipo');
    }
}

function pantallaCompletaTablero() {
    const el = document.getElementById('pantallaTablero');
    if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
    } else if (el.requestFullscreen) {
        el.requestFullscreen().catch(() => {});
    }
}

// Arma el conjunto de managers y clientes que le toca ver al tablero, segun si esta
// scoped a una oficina puntual o mostrando todo el negocio.
function alcanceTablero() {
    let managers, titulo;
    if (tableroOficinaId) {
        const oficina = estado.managers.find(m => m.id === tableroOficinaId);
        managers = subordinadosRecursivos(tableroOficinaId);
        titulo = oficina ? oficina.nombre : 'Equipo';
    } else {
        managers = estado.managers.filter(m => subordinadosRecursivos(m.id).length === 0);
        titulo = 'Todos los managers';
    }
    const idsManagers = managers.map(m => m.id);
    const clientes = estado.clientes.filter(c => idsManagers.includes(c.managerId));
    return { managers, clientes, titulo };
}

function coloresSemaforoCss(color) {
    return { verde: '#16A34A', amarillo: '#D97706', rojo: '#DC2626', gris: '#94A3B8' }[color] || '#94A3B8';
}

async function renderTablero() {
    const cont = document.getElementById('tableroContenido');
    const { managers, clientes, titulo } = alcanceTablero();
    document.getElementById('tableroSubtitulo').textContent = titulo;

    if (managers.length === 0 || clientes.length === 0) {
        cont.innerHTML = `<div class="vacio"><div class="vacio-emoji">📽️</div>Todavia no hay clientes cargados para mostrar el tablero de este equipo.</div>`;
        return;
    }

    const { total, gestionados, porGestionar } = contarGestion(clientes);
    const avance = total > 0 ? Math.round((gestionados / total) * 100) : 0;
    const ritmo = clientesPorDia(clientes);
    const efectividad = tasaEfectividad(clientes);
    const tiempoResp = tiempoPromedioRespuesta(clientes);
    const noAtendio = tasaNoAtendio(clientes);

    // Ranking + resumen de semaforos: se calculan manager por manager dentro del alcance.
    const filasRanking = managers.map(m => {
        const clientesM = clientes.filter(c => c.managerId === m.id);
        const { total: totalM, gestionados: gestionadosM } = contarGestion(clientesM);
        const avanceM = totalM > 0 ? Math.round((gestionadosM / totalM) * 100) : 0;
        const semaforo = calcularSemaforo(m, clientesM);
        return { manager: m, total: totalM, gestionados: gestionadosM, avance: avanceM, semaforo };
    }).sort((a, b) => b.avance - a.avance);

    const resumenSemaforo = { verde: 0, amarillo: 0, rojo: 0, gris: 0 };
    filasRanking.forEach(f => { resumenSemaforo[f.semaforo.color]++; });

    const distribucion = distribucionPorDiaSemana(clientes);

    cont.innerHTML = `
        <div class="tablero-grid">
            <div class="tablero-kpi" style="--color-kpi:${coloresSemaforoCss(avance >= 80 ? 'verde' : avance >= 50 ? 'amarillo' : 'rojo')};">
                <div class="tablero-kpi-valor">${avance}%</div>
                <div class="tablero-kpi-label">Avance del equipo</div>
                <div class="tablero-kpi-sub">${gestionados} de ${total} gestionados · faltan ${porGestionar}</div>
            </div>
            <div class="tablero-kpi" style="--color-kpi:#7C5CFF;">
                <div class="tablero-kpi-valor">${ritmo.toFixed(1)}</div>
                <div class="tablero-kpi-label">Visitas / dia (promedio)</div>
            </div>
            <div class="tablero-kpi" style="--color-kpi:#FFB020;">
                <div class="tablero-kpi-valor">${efectividad != null ? efectividad + '%' : '—'}</div>
                <div class="tablero-kpi-label">Tasa de efectividad</div>
                <div class="tablero-kpi-sub">Citas cerradas vs. retirados</div>
            </div>
            <div class="tablero-kpi" style="--color-kpi:#0EA5A0;">
                <div class="tablero-kpi-valor">${tiempoResp != null ? tiempoResp + 'd' : '—'}</div>
                <div class="tablero-kpi-label">Tiempo promedio de respuesta</div>
            </div>
            <div class="tablero-kpi" style="--color-kpi:#DC2626;">
                <div class="tablero-kpi-valor">${noAtendio != null ? noAtendio + '%' : '—'}</div>
                <div class="tablero-kpi-label">Tasa de "no atendió"</div>
            </div>
            <div class="tablero-kpi tablero-kpi-semaforos">
                <div class="tablero-kpi-label" style="margin-bottom:8px;">Semáforo del equipo</div>
                <div class="tablero-semaforo-fila">
                    <span class="tablero-punto" style="background:#16A34A;"></span> ${resumenSemaforo.verde} a tiempo
                    <span class="tablero-punto" style="background:#D97706;"></span> ${resumenSemaforo.amarillo} en riesgo
                    <span class="tablero-punto" style="background:#DC2626;"></span> ${resumenSemaforo.rojo} atrasados
                    <span class="tablero-punto" style="background:#94A3B8;"></span> ${resumenSemaforo.gris} sin fecha
                </div>
            </div>
        </div>

        <div class="tarjeta">
            <h3 style="margin:0 0 12px;">🏆 Ranking por avance</h3>
            <div class="tablero-ranking">
                ${filasRanking.map((f, i) => `
                    <div class="tablero-ranking-fila">
                        <span class="tablero-ranking-puesto">#${i + 1}</span>
                        <span class="tablero-ranking-nombre">${f.manager.nombre}${semaforoHTML(f.manager, clientes.filter(c => c.managerId === f.manager.id), 'semaforo-tablero-' + f.manager.id)}</span>
                        <div class="tablero-ranking-barra-wrap"><div class="tablero-ranking-barra" style="width:${f.avance}%;background:${coloresSemaforoCss(f.semaforo.color)};"></div></div>
                        <span class="tablero-ranking-pct">${f.avance}%</span>
                    </div>
                    <div id="semaforo-tablero-${f.manager.id}"></div>
                `).join('')}
            </div>
        </div>

        <div class="tablero-graficos">
            <div class="tarjeta">
                <h3 style="margin:0 0 12px;">📅 Gestiones por día de la semana</h3>
                <canvas id="tableroCanvasSemana" height="220"></canvas>
            </div>
            <div class="tarjeta">
                <h3 style="margin:0 0 12px;">📈 Curva de avance en el tiempo</h3>
                <canvas id="tableroCanvasHistorial" height="220"></canvas>
                <p class="texto-suave" id="tableroHistorialAviso" style="margin-top:8px;"></p>
            </div>
        </div>
    `;

    // Grafico de barras: dia de la semana.
    if (tableroChartSemana) { tableroChartSemana.destroy(); tableroChartSemana = null; }
    const ctxSemana = document.getElementById('tableroCanvasSemana');
    if (ctxSemana && typeof Chart !== 'undefined') {
        tableroChartSemana = new Chart(ctxSemana, {
            type: 'bar',
            data: {
                labels: distribucion.map(d => d.dia.slice(0, 3)),
                datasets: [{ label: 'Gestiones', data: distribucion.map(d => d.cantidad), backgroundColor: '#7C5CFF', borderRadius: 6 }]
            },
            options: { responsive: true, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, ticks: { precision: 0 } } } }
        });
    }

    // Grafico de linea: curva de avance en el tiempo (historial diario).
    if (tableroChartHistorial) { tableroChartHistorial.destroy(); tableroChartHistorial = null; }
    const dias = await obtenerHistorial();
    const idsManagers = managers.map(m => m.id);
    const serie = serieAvanceEnTiempo(dias, idsManagers);
    const avisoHistorial = document.getElementById('tableroHistorialAviso');
    if (avisoHistorial) {
        avisoHistorial.textContent = serie.length <= 1
            ? 'El historial se empezo a guardar recien: en unos dias esta curva va a mostrar la tendencia real.'
            : '';
    }
    const ctxHistorial = document.getElementById('tableroCanvasHistorial');
    if (ctxHistorial && typeof Chart !== 'undefined') {
        tableroChartHistorial = new Chart(ctxHistorial, {
            type: 'line',
            data: {
                labels: serie.map(s => s.fecha.slice(5)), // "MM-DD"
                datasets: [{ label: '% Avance', data: serie.map(s => s.avance), borderColor: '#16A34A', backgroundColor: 'rgba(22,163,74,0.15)', fill: true, tension: 0.3, spanGaps: true }]
            },
            options: { responsive: true, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, max: 100 } } }
        });
    }
}

// Pone primero a los clientes gestionados mas recientemente (para que en el Excel
// no queden salteados entre cientos de pendientes). Los que nunca se han tocado
// quedan al final, en el mismo orden en que se cargaron.
function ordenarPorGestionReciente(clientes) {
    return [...clientes].sort((a, b) => {
          if (a.fechaHoraLlegada && b.fechaHoraLlegada) return b.fechaHoraLlegada.localeCompare(a.fechaHoraLlegada);
          if (a.fechaHoraLlegada) return -1;
          if (b.fechaHoraLlegada) return 1;
          return 0;
    });
}

// Ordena los clientes en el mismo orden en que la app arma la ruta del dia (guardado en
// c.ordenRuta cada vez que un manager toca "Comenzar mi ruta" — ver construirRuta()).
// Esto es lo que se usa para los Excel exportables, para que el numero de la columna
// "Orden" corresponda exactamente al recorrido que la app calculo, del 1 hasta el ultimo,
// sin importar si el cliente ya fue gestionado o todavia esta pendiente. Los clientes que
// todavia no tienen ese numero (por ejemplo, recien cargados y el manager no ha abierto su
// ruta todavia) quedan al final, en el orden en que se cargaron.
function ordenarPorRuta(clientes) {
    return [...clientes].sort((a, b) => {
          const oa = a.ordenRuta, ob = b.ordenRuta;
          if (oa != null && ob != null) return oa - ob;
          if (oa != null) return -1;
          if (ob != null) return 1;
          return 0;
    });
}

// Parte una direccion guardada como texto unico ("calle, ciudad, XX 12345") en dos partes
// SOLO para mostrarla en los reportes exportables: calle y ciudad (ciudad, estado y codigo
// postal juntos). El dato original guardado en el cliente (c.direccion) NO se toca, asi que
// la navegacion con Google Maps y el mapa dentro de la app siguen funcionando exactamente
// igual que siempre; esto es nada mas una transformacion de presentacion para el Excel.
// Tambien limpia un error de datos viejo donde algunas direcciones quedaron con el estado
// repetido dos veces al final (ej: "Oxford, NC 27565-7206, NC" -> "Oxford, NC 27565-7206").
function separarDireccion(direccionCompleta) {
    if (!direccionCompleta) return { calle: '', ciudad: '' };
    const idx = direccionCompleta.indexOf(',');
    if (idx === -1) return { calle: direccionCompleta.trim(), ciudad: '' };
    const calle = direccionCompleta.slice(0, idx).trim();
    let ciudad = direccionCompleta.slice(idx + 1).trim();
    const matchDuplicado = ciudad.match(/^(.*\b([A-Za-z]{2})\s+\d{5}(\s*-\s*\d{4})?),\s*([A-Za-z]{2})\s*$/);
    if (matchDuplicado && matchDuplicado[2].toUpperCase() === matchDuplicado[4].toUpperCase()) {
        ciudad = matchDuplicado[1].trim();
    }
    return { calle, ciudad };
}

// Quita caracteres que Excel no permite en el nombre de una pestaña (\ / ? * [ ] :)
// y la recorta a 31 caracteres (el limite de Excel).
function nombreHojaSeguro(nombre) {
    return (nombre || 'Manager').replace(/[\\\/\?\*\[\]:]/g, '').slice(0, 31) || 'Manager';
}

// Escribe una tabla (arreglo de objetos, como los que arma XLSX.utils.json_to_sheet)
// empezando en la fila indicada, con encabezados en negrita y columnas con ancho
// automatico. Devuelve la siguiente fila libre despues de la tabla.
function escribirTablaDesdeObjetos(hoja, filaInicio, filas) {
    if (!filas || filas.length === 0) return filaInicio;
    const columnas = Object.keys(filas[0]);
    const filaEncabezado = hoja.getRow(filaInicio);
    columnas.forEach((col, i) => {
          const celda = filaEncabezado.getCell(i + 1);
          celda.value = col;
          celda.font = { bold: true };
    });
    filas.forEach((obj, idx) => {
          const fila = hoja.getRow(filaInicio + 1 + idx);
          columnas.forEach((col, i) => { fila.getCell(i + 1).value = obj[col] ?? ''; });
    });
    columnas.forEach((col, i) => {
          const anchoMax = Math.max(col.length, ...filas.map(f => String(f[col] ?? '').length));
          hoja.getColumn(i + 1).width = Math.min(40, Math.max(10, anchoMax + 2));
    });
    return filaInicio + 1 + filas.length;
}

// Inserta el grafico 3D de un canjunto de clientes en la esquina superior izquierda de
// la hoja, dejando espacio libre debajo para la tabla de datos. Devuelve la fila donde
// puede empezar la tabla sin toparse con la imagen.
// "opciones" es opcional:
//  - { manager }: agrega el semaforo de cumplimiento de ESE manager (color + motivo) a
//    la derecha del grafico. Se usa en "Mi Excel" y en cada hoja por manager.
//  - { ranking: true }: en vez del semaforo de un manager, agrega la lista completa de
//    managers ordenada de mayor a menor avance. Se usa en la hoja "Resumen" (grupal).
// En los dos casos se agregan tambien: % de avance, tasa de efectividad, ritmo diario,
// tiempo promedio de respuesta y tasa de "no atendio" — las mismas metricas nuevas que
// se ven en el tablero "Modo pantalla grande" dentro de la app.
function insertarGrafico3DEnHoja(wb, hoja, clientes, titulo, opciones) {
    const imagenBase64 = dibujarGrafico3D(datosGraficoDeClientes(clientes), titulo);
    const idImagen = wb.addImage({ base64: imagenBase64, extension: 'png' });
    hoja.addImage(idImagen, { tl: { col: 0, row: 0 }, ext: { width: 560, height: 340 } });

    const opts = opciones || {};
    const colStats = 10; // columna J: queda libre a la derecha de la imagen (560px de ancho)
    hoja.getColumn(colStats).width = 34;
    let fila = 1;

    const totalizado = contarGestion(clientes);
    const avance = totalizado.total > 0 ? Math.round((totalizado.gestionados / totalizado.total) * 100) : 0;
    const efectividad = tasaEfectividad(clientes);
    const ritmo = clientesPorDia(clientes);
    const tiempoResp = tiempoPromedioRespuesta(clientes);
    const noAtendio = tasaNoAtendio(clientes);

    const escribirCelda = (texto, extra) => {
        const c = hoja.getRow(fila).getCell(colStats);
        c.value = texto;
        if (extra && extra.negrita) c.font = { bold: true, size: extra.tamano || 11 };
        if (extra && extra.fondo) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: extra.fondo } };
        if (extra && extra.envolver) c.alignment = { wrapText: true, vertical: 'top' };
        fila++;
    };

    escribirCelda(`Avance: ${avance}%`, { negrita: true, tamano: 14 });

    if (opts.manager) {
        const { color, texto } = calcularSemaforo(opts.manager, clientes);
        const fondoHex = { verde: 'FFBBF7D0', amarillo: 'FFFDE68A', rojo: 'FFFCA5A5', gris: 'FFE2E8F0' }[color] || 'FFE2E8F0';
        escribirCelda(`Estatus: ${color.toUpperCase()}`, { negrita: true, fondo: fondoHex });
        hoja.getRow(fila).height = 60;
        escribirCelda(texto, { envolver: true });
        fila++; // fila libre antes de seguir
    }

    escribirCelda(`Efectividad: ${efectividad != null ? efectividad + '%' : 'Sin datos aun'}`);
    escribirCelda(`Ritmo: ${ritmo.toFixed(1)} clientes/dia`);
    escribirCelda(`Tiempo de respuesta: ${tiempoResp != null ? tiempoResp + ' dias' : 'Sin datos aun'}`);
    escribirCelda(`Tasa "no atendio": ${noAtendio != null ? noAtendio + '%' : 'Sin datos aun'}`);

    if (opts.ranking) {
        fila++;
        escribirCelda('Ranking por avance:', { negrita: true });
        // opts.ranking puede ser "true" (ranking de todo el negocio) o un arreglo de
        // managers puntual (por ejemplo, solo los de una oficina) para que el ranking
        // coincida exactamente con quienes salen en este Excel.
        const listaParaRanking = Array.isArray(opts.ranking)
            ? opts.ranking
            : estado.managers.filter(m => subordinadosRecursivos(m.id).length === 0);
        const filasRanking = listaParaRanking
            .map(m => {
                        const clientesM = estado.clientes.filter(c => c.managerId === m.id);
                        const t = contarGestion(clientesM);
                        const av = t.total > 0 ? Math.round((t.gestionados / t.total) * 100) : 0;
                        return { nombre: m.nombre, avance: av };
            })
            .sort((a, b) => b.avance - a.avance);
        filasRanking.forEach((f, i) => escribirCelda(`${i + 1}. ${f.nombre} — ${f.avance}%`));
    }

    return 19; // ~340px de imagen a ~20px por fila, mas un respiro (la tabla principal va en columna A)
}

// Convierte el workbook de ExcelJS en un archivo .xlsx descargable y lo dispara.
async function descargarWorkbook(wb, nombreArchivo) {
    const buffer = await wb.xlsx.writeBuffer();
    const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = nombreArchivo;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// Arma y descarga un Excel con hoja Resumen (grafico grupal + ranking), hoja "Todos los
// clientes" y una hoja por manager — a partir de CUALQUIER lista de managers que se le
// pase. Asi, el mismo codigo sirve tanto para "Excel general" (admin, todos los
// managers del negocio) como para "Excel del equipo" (manager de oficina, solo sus
// sub-managers), sin duplicar logica.
async function construirYDescargarExcel(managers, nombreArchivoBase, tituloGrupal) {
      const resumen = [];
      const consolidado = [];
      const hojasPorManager = [];
      let clientesDeTodoElEquipo = [];

      managers.forEach(m => {
              const clientesM = ordenarPorRuta(estado.clientes.filter(c => c.managerId === m.id));
              clientesDeTodoElEquipo = clientesDeTodoElEquipo.concat(clientesM);

              hojasPorManager.push({
                        nombre: m.nombre,
                        manager: m,
                        clientes: clientesM,
                        filas: clientesM.map((c, idx) => {
                                    const { calle, ciudad } = separarDireccion(c.direccion);
                                    return {
                                    Orden: idx + 1,
                                    Codigo: c.codigo || '',
                                    Estatus: c.estatus,
                                    Nombre: c.nombre,
                                    Direccion: calle,
                                    Ciudad: ciudad,
                                    Telefono: c.telefono,
                            'Fecha de gestion': formatearSoloFecha(c.fechaHoraLlegada), 'Hora de gestion': formatearSoloHora(c.fechaHoraLlegada),
                                    'Fecha cita': c.citaFecha || '',
                                    'Hora cita': c.citaHora || '',
                                    'Telefono cita': c.citaTelefono || '',
                                    'Observaciones cita': c.citaObservaciones || '',
                                    'Hora de visita': c.horaLlegada || '',
                                    'Hora de llegada aprox.': c.horaEntradaAprox ? formatearSoloHora(c.horaEntradaAprox) : '',
                                    'Permanencia aprox. (min)': (typeof c.permanenciaMinutos === 'number') ? c.permanenciaMinutos : '',
                                    Observaciones: c.observaciones || ''
                                    };
                        })
              });

              const resumenM = contarGestion(clientesM);
              resumen.push({
                        Manager: m.nombre,
                        'Total clientes': clientesM.length,
                        Gestionados: resumenM.gestionados,
                        'Por gestionar': resumenM.porGestionar,
                        'Citas efectivas': resumenM.citas,
                        Retirados: resumenM.retirados,
                        'Vencimiento': formatearFechaSimple(m.fechaVencimiento)
              });

              clientesM.forEach((c, idx) => {
                        const { calle, ciudad } = separarDireccion(c.direccion);
                        consolidado.push({
                                    Manager: m.nombre,
                                    Orden: idx + 1,
                                    Codigo: c.codigo || '',
                                    Estatus: c.estatus,
                                    Nombre: c.nombre,
                                    Direccion: calle,
                                    Ciudad: ciudad,
                                    Telefono: c.telefono,
                                    'Fecha de gestion': formatearSoloFecha(c.fechaHoraLlegada), 'Hora de gestion': formatearSoloHora(c.fechaHoraLlegada),
                                    'Fecha cita': c.citaFecha || '',
                                    'Hora cita': c.citaHora || '',
                                    'Telefono cita': c.citaTelefono || '',
                                    'Observaciones cita': c.citaObservaciones || '',
                                    'Hora de llegada aprox.': c.horaEntradaAprox ? formatearSoloHora(c.horaEntradaAprox) : '',
                                    'Permanencia aprox. (min)': (typeof c.permanenciaMinutos === 'number') ? c.permanenciaMinutos : '',
                                    Observaciones: c.observaciones || ''
                        });
              });
      });

      // Paradas de 5+ minutos detectadas por GPS que NO corresponden a ningun
      // cliente asignado (ej. almuerzo, gasolina, trafico parado), de todos los
      // managers de este export juntos.
      const paradasNoProgramadas = [];
      managers.forEach(m => {
              (m.paradasNoProgramadas || []).forEach(p => {
                        paradasNoProgramadas.push({
                                  Manager: m.nombre,
                                  Fecha: formatearSoloFecha(p.horaInicio),
                                  'Hora inicio': formatearSoloHora(p.horaInicio),
                                  'Hora fin': formatearSoloHora(p.horaFin),
                                  'Duracion (min)': p.duracionMinutos,
                                  'Direccion aproximada': p.direccionAprox || 'No disponible'
                        });
              });
      });
      if (paradasNoProgramadas.length === 0) paradasNoProgramadas.push({ Aviso: 'No se detectaron paradas no programadas de 5+ minutos.' });

      const wb = new ExcelJS.Workbook();
      const nombresUsados = new Set(['Todos los clientes', 'Resumen', 'Paradas no programadas']);

      // Hoja Resumen: grafico 3D grupal (todo el equipo junto) + la tabla de siempre.
      const hojaResumen = wb.addWorksheet('Resumen');
      const filaTablaResumen = insertarGrafico3DEnHoja(wb, hojaResumen, clientesDeTodoElEquipo, tituloGrupal, { ranking: managers });
      escribirTablaDesdeObjetos(hojaResumen, filaTablaResumen, resumen);

      // Hoja con todos los clientes de todos los managers juntos (sin grafico, es la
      // hoja "de trabajo" para filtrar/buscar).
      const hojaConsolidada = wb.addWorksheet('Todos los clientes');
      escribirTablaDesdeObjetos(hojaConsolidada, 1, consolidado);

      // Hoja de paradas de 5+ minutos en lugares que no son clientes asignados.
      const hojaParadas = wb.addWorksheet('Paradas no programadas');
      escribirTablaDesdeObjetos(hojaParadas, 1, paradasNoProgramadas);

      // Una hoja por manager, cada una con su propio grafico 3D arriba de su tabla.
      hojasPorManager.forEach(h => {
              let nombreHoja = nombreHojaSeguro(h.nombre);
              let sufijo = 2;
              while (nombresUsados.has(nombreHoja)) { nombreHoja = nombreHojaSeguro(h.nombre).slice(0, 28) + ' ' + sufijo; sufijo++; }
              nombresUsados.add(nombreHoja);
              const hoja = wb.addWorksheet(nombreHoja);
              const filaTabla = insertarGrafico3DEnHoja(wb, hoja, h.clientes, h.nombre, { manager: h.manager });
              escribirTablaDesdeObjetos(hoja, filaTabla, h.filas);
      });

      await descargarWorkbook(wb, `${nombreArchivoBase}_${new Date().toISOString().slice(0,10)}.xlsx`);
}

// Excel general del admin: TODOS los managers del negocio.
async function exportarExcelGeneral() {
      await construirYDescargarExcel(estado.managers, 'Quantica_Rutas', 'Equipo completo');
}

// Excel de un manager de oficina: solo SU equipo (sus sub-managers), sin ver ni exponer
// datos de otras oficinas. Se usa desde el boton "Descargar Excel del equipo" en
// "Mi equipo".
async function exportarExcelEquipo(oficinaId) {
      const oficina = estado.managers.find(m => m.id === oficinaId);
      const managers = subordinadosRecursivos(oficinaId);
      if (managers.length === 0) {
                alert('Todavia no tienes a nadie en tu equipo para exportar.');
                return;
      }
      const nombreOficina = oficina ? oficina.nombre : 'Mi equipo';
      await construirYDescargarExcel(managers, `Equipo_${nombreOficina.replace(/\s+/g, '_')}`, nombreOficina);
}

// ============================================================
// VISTA MANAGER — SALUDO
// ============================================================
function prepararSaludo(manager) {
        aplicarFondoPersonalizado(manager);
        reproducirAudioBienvenida(manager);
        document.getElementById('saludoNombre').textContent = `¡Hola, ${manager.nombre.split(' ')[0]}!`;
        const pendientes = estado.clientes.filter(c => c.managerId === manager.id && c.estatus !== 'retirado' && !c.horaLlegada);
        const fcManager = fechaCargaDe(manager.id);
        const cargaTxtManager = fcManager ? ` (ruta cargada el ${formatearSoloFecha(fcManager)})` : '';
        document.getElementById('saludoResumen').textContent =
                    pendientes.length > 0
                ? `Esta es tu ruta de hoy${cargaTxtManager}: tienes ${pendientes.length} cliente${pendientes.length === 1 ? '' : 's'} por visitar.`
                        : `No tienes clientes pendientes por ahora${cargaTxtManager}. Avísale a tu administrador si esperas cartera nueva.`;
        const btnEquipo = document.getElementById('btnMiEquipo');
        if (btnEquipo) btnEquipo.style.display = tieneEquipo(manager.id) ? '' : 'none';
        // Los botones para cambiar el fondo (foto/video) solo se ven si este manager ES la
        // oficina (no un sub-manager): asi cada oficina controla su propio fondo, y no hay
        // confusion de "cual sub-manager cambio el fondo de todos".
        const btnMiFondo = document.getElementById('btnMiFondo');
        if (btnMiFondo) btnMiFondo.style.display = manager.esOficina ? '' : 'none';
        const btnMiFondoVideo = document.getElementById('btnMiFondoVideo');
        if (btnMiFondoVideo) btnMiFondoVideo.style.display = manager.esOficina ? '' : 'none';
        const btnMiFondoAudio = document.getElementById('btnMiFondoAudio');
        if (btnMiFondoAudio) btnMiFondoAudio.style.display = manager.esOficina ? '' : 'none';
        // Estadisticas 3D del propio manager, visibles apenas entra a la app cada dia,
        // antes de empezar a trabajar (sin tener que tocar ningun boton).
        const clientesM = estado.clientes.filter(c => c.managerId === manager.id);
        const contGrafico = document.getElementById('saludoGrafico3D');
        if (contGrafico) contGrafico.innerHTML = clientesM.length > 0 ? graficoImgHTML(clientesM, 'Tu avance') : '';
        // Cilindro 3D giratorio con las mismas cifras (asignadas/vas/te faltan/avance),
        // pero grande e interactivo — se agrega AL LADO del grafico de arriba, no lo
        // reemplaza. Se ve apenas el manager entra a su app, sin tocar ningun boton.
        const contCilindro = document.getElementById('saludoCilindro3D');
        if (contCilindro) {
                    if (clientesM.length > 0) crearCilindro3D('saludoCilindro3D', manager, clientesM);
                    else { destruirCilindro3D('saludoCilindro3D'); contCilindro.innerHTML = ''; }
        }
        // "Vas en el puesto X de Y de tu equipo": solo aplica a sub-managers que
        // pertenecen a una oficina (un manager de oficina no compite contra si mismo).
        const contPosicion = document.getElementById('saludoPosicionEquipo');
        if (contPosicion) {
                    const pos = posicionEnEquipo(manager);
                    contPosicion.textContent = pos
                        ? `🏆 Vas en el puesto ${pos.posicion} de ${pos.deCuantos} de tu equipo (${pos.avance}% de avance).`
                        : '';
        }
}

async function iniciarJornada() {
    // Volvemos a traer el estado mas reciente antes de arrancar, por si el administrador
    // desactivo esta cuenta mientras el manager ya tenia la app abierta.
    await cargarEstado();
    let manager = estado.managers.find(m => m.id === managerActivoId);
    if (!manager || manager.activo === false) {
        mostrarPantalla('pantallaCuentaDesactivada');
        return;
    }
    if (!manager.jornadaInicio || huboVisitaAyer(manager)) {
          await actualizarEstado((est) => {
                  const m = est.managers.find(x => x.id === managerActivoId);
                  if (m && (!m.jornadaInicio || huboVisitaAyer(m))) {
                            m.jornadaInicio = new Date().toISOString();
                            m.jornadaFin = null;
                  }
          });
          manager = estado.managers.find(m => m.id === managerActivoId);
    }
    await construirRuta(manager);
    mostrarPantalla('pantallaRuta');
    iniciarRastreoUbicacion();
}

function huboVisitaAyer() { return false; } // simplificado para Fase 1

// ============================================================
// CONSTRUIR RUTA (ordenar clientes por cercanía)
// ============================================================
function obtenerUbicacion() {
    return new Promise(resolve => {
          if (!navigator.geolocation) return resolve(null);
          navigator.geolocation.getCurrentPosition(
                  pos => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
                  () => resolve(null),
            { timeout: 5000 }
                );
    });
}

// ============================================================
// UBICACION EN VIVO (mientras el manager tiene la app abierta trabajando su ruta)
// ============================================================
// No usamos la ubicacion "en vivo" para armar ni reordenar la ruta (eso sigue
// siendo siempre el punto de inicio fijo + el orden ya guardado, como antes). Esto
// es solo para que Omar/el supervisor puedan ver en un mapa por donde anda el
// manager en este momento, y para poder exigir cercania real al marcar una visita.
let watchIdUbicacion = null;
let ultimoEnvioUbicacionMs = 0;
let siguiendoRutaActiva = false; // true mientras el manager esta trabajando su jornada

// Antes esto se descartaba en silencio (si el celular negaba el permiso de
// ubicacion, o fallaba por cualquier otra razon, no quedaba ningun rastro ni
// para el manager ni para Omar: simplemente nunca aparecia el punto en el
// mapa, sin forma de saber por que). Ahora guardamos el estado real:
//   'pendiente'  -> todavia no sabemos (recien se esta por preguntar el permiso)
//   'activo'     -> esta funcionando y mandando ubicacion
//   'bloqueado'  -> el celular/navegador nego el permiso de ubicacion
//   'error'      -> fallo por otra razon (sin señal GPS, timeout, etc.)
// Este estado se muestra de dos formas distintas, a proposito con tonos
// diferentes: al propio manager, chiquito y neutral (no acusador, no menciona
// que alguien lo esta "viendo"); y al supervisor/administrador, en el panel de
// managers, para que sea el ADMIN quien decida pedirle a esa persona que
// active la ubicacion (ver reportarPermisoUbicacion mas abajo).
let estadoUbicacionTracking = 'pendiente';
let ultimoEstadoUbicacionReportado = null; // evita mandar el mismo estado dos veces seguidas al servidor

// Detecta si el celular es iPhone/iPad o Android a partir del propio navegador
// (esto SI se puede saber desde una pagina web). Con eso le mostramos a cada
// manager los pasos EXACTOS para activar la ubicacion en SU tipo de celular,
// en vez de un texto generico. Lo que no se puede hacer desde una pagina web
// (en ningun celular) es abrir nosotros mismos la app de Configuracion en la
// pantalla exacta — eso esta bloqueado por seguridad en todos los navegadores
// y solo lo pueden hacer las apps instaladas desde la tienda de aplicaciones.
function detectarPlataforma() {
    const ua = (navigator.userAgent || '') + ' ' + (navigator.platform || '');
    if (/iphone|ipad|ipod/i.test(ua)) return 'ios';
    if (/android/i.test(ua)) return 'android';
    return 'otro';
}

function pasosUbicacionBloqueada() {
    const plataforma = detectarPlataforma();
    if (plataforma === 'ios') {
          return [
                '1. Abre "Ajustes" en tu celular.',
                '2. Toca "Privacidad y seguridad".',
                '3. Toca "Localización".',
                '4. Busca "Safari" (o el navegador que uses) en la lista y tócalo.',
                '5. Elige "Mientras se usa la app".',
                '6. Cierra esta app por completo y vuelve a abrirla.',
          ];
    }
    if (plataforma === 'android') {
          return [
                '1. Abre Chrome.',
                '2. Toca los tres puntos (arriba a la derecha) y luego "Configuración".',
                '3. Toca "Configuración del sitio".',
                '4. Toca "Ubicación".',
                '5. Busca "quantica-rutas.netlify.app" en bloqueados y tócalo.',
                '6. Cambia el permiso a "Permitir".',
                '7. Cierra esta app por completo y vuelve a abrirla.',
          ];
    }
    return ['Busca en la configuración de tu navegador los "permisos del sitio" y activa el permiso de Ubicación para esta página.'];
}

function actualizarBadgeUbicacion() {
    const el = document.getElementById('badgeUbicacionManager');
    if (!el) return;
    const info = {
          pendiente: { texto: '📍 Activando ubicación…', clase: 'badge-ubicacion-pendiente' },
          activo:    { texto: '📍 Ubicación activa', clase: 'badge-ubicacion-activo' },
          bloqueado: { texto: '📍 Ubicación no activada', clase: 'badge-ubicacion-bloqueado' },
          error:     { texto: '📍 Ubicación no disponible', clase: 'badge-ubicacion-bloqueado' }
    }[estadoUbicacionTracking] || { texto: '', clase: 'badge-ubicacion-pendiente' };
    el.textContent = info.texto;
    el.className = 'badge-ubicacion ' + info.clase;
    const btn = document.getElementById('btnReintentarUbicacion');
    if (btn) {
          btn.style.display = (estadoUbicacionTracking === 'bloqueado' || estadoUbicacionTracking === 'error') ? 'inline-block' : 'none';
    }
    const instr = document.getElementById('instruccionesUbicacionManager');
    if (instr) {
          if (estadoUbicacionTracking === 'bloqueado') {
                instr.innerHTML = pasosUbicacionBloqueada().map(p => `<div>${p}</div>`).join('');
                instr.style.display = '';
          } else if (estadoUbicacionTracking === 'error') {
                instr.innerHTML = '<div>No se pudo obtener tu ubicación. Revisa que el GPS de tu celular esté activado y que tengas señal, y toca "Reintentar".</div>';
                instr.style.display = '';
          } else {
                instr.innerHTML = '';
                instr.style.display = 'none';
          }
    }
}

function reintentarUbicacion() {
    // Un toque del propio manager sobre un boton (gesto del usuario) es lo que
    // puede hacer que el navegador vuelva a preguntar el permiso si solo lo
    // habia "despedido" sin elegir, en vez de negarlo de forma permanente.
    detenerRastreoUbicacion();
    iniciarRastreoUbicacion();
}

async function reportarPermisoUbicacion(nuevoEstado) {
    // Guarda este estado en el registro del propio manager (igual que
    // jornadaInicio/jornadaFin) para que el ADMINISTRADOR lo vea directo en su
    // panel de managers (renderPanelAdmin / verEquipo), sin tener que entrar
    // a "Ver en vivo" de cada persona una por una. Solo se manda cuando el
    // estado realmente CAMBIA (no en cada chequeo de posicion), para no
    // saturar de guardados el documento principal de managers/clientes.
    if (nuevoEstado === ultimoEstadoUbicacionReportado) return;
    ultimoEstadoUbicacionReportado = nuevoEstado;
    try {
          await actualizarEstado((est) => {
                const m = est.managers.find(x => x.id === managerActivoId);
                if (m) m.ubicacionPermiso = nuevoEstado;
          });
    } catch (e) { /* no bloquea nada si falla: es solo informativo para el admin */ }
}

function enviarPuntoUbicacion(lat, lng) {
    // "Dispara y olvida": si falla (sin señal, etc.) no pasa nada grave, se perdio
    // nomas ese punto puntual del recorrido — el siguiente que se mande seguira
    // funcionando normal. Nunca debe poder afectar ni bloquear el uso de la app.
    fetch(API_UBICACION, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ managerId: managerActivoId, lat, lng })
    }).catch(() => {});
}

function iniciarRastreoUbicacion() {
    if (!navigator.geolocation) {
          estadoUbicacionTracking = 'error';
          actualizarBadgeUbicacion();
          reportarPermisoUbicacion('error');
          return;
    }
    if (watchIdUbicacion !== null) return;
    siguiendoRutaActiva = true;
    estadoUbicacionTracking = 'pendiente';
    actualizarBadgeUbicacion();
    watchIdUbicacion = navigator.geolocation.watchPosition(
          pos => {
                if (estadoUbicacionTracking !== 'activo') {
                      estadoUbicacionTracking = 'activo';
                      actualizarBadgeUbicacion();
                      reportarPermisoUbicacion('activo');
                }
                const ahora = Date.now();
                // El GPS del celular puede avisar cambios varias veces por segundo;
                // solo mandamos un punto cada INTERVALO_ENVIO_UBICACION_MS para no
                // gastar datos/bateria de mas ni llenar el servidor de puntos.
                if (ahora - ultimoEnvioUbicacionMs < INTERVALO_ENVIO_UBICACION_MS) return;
                ultimoEnvioUbicacionMs = ahora;
                if (document.hidden) return; // app en segundo plano: no mandamos (ver nota abajo)
                enviarPuntoUbicacion(pos.coords.latitude, pos.coords.longitude);
          },
          (err) => {
                // Antes esto se ignoraba del todo. Ahora, si el celular nego el
                // permiso de ubicacion (codigo 1 = PERMISSION_DENIED) lo guardamos
                // para que el ADMINISTRADOR lo vea en su panel (ver
                // reportarPermisoUbicacion), en vez de que nadie se entere nunca de
                // por que "no aparece en el mapa".
                const nuevoEstado = (err && err.code === 1) ? 'bloqueado' : 'error';
                estadoUbicacionTracking = nuevoEstado;
                actualizarBadgeUbicacion();
                reportarPermisoUbicacion(nuevoEstado);
          },
          { enableHighAccuracy: true, maximumAge: 10000, timeout: 15000 }
    );
}

function detenerRastreoUbicacion() {
    siguiendoRutaActiva = false;
    if (watchIdUbicacion !== null && navigator.geolocation) {
          navigator.geolocation.clearWatch(watchIdUbicacion);
    }
    watchIdUbicacion = null;
    estadoUbicacionTracking = 'pendiente';
    ultimoEstadoUbicacionReportado = null; // para que la proxima jornada vuelva a reportar su primer resultado
}

// El rastreo "en vivo" solo tiene sentido mientras la pantalla de la app esta
// realmente abierta y visible (ver aviso que se le dio a Omar: en un celular, el
// navegador deja de poder usar el GPS en cuanto la pantalla se bloquea o se cambia
// de app). Cuando vuelve a quedar visible, retomamos mandando puntos enseguida.
document.addEventListener('visibilitychange', () => {
    if (!document.hidden && siguiendoRutaActiva) {
          ultimoEnvioUbicacionMs = 0; // para que mande un punto fresco apenas vuelva
    }
});

// ============================================================
// HORA DE LLEGADA Y PERMANENCIA APROXIMADA POR CLIENTE
// ============================================================
// A partir del recorrido GPS del dia (el mismo que usa "Ver en vivo"), calculamos
// cuanto tiempo aproximado estuvo el manager parado en la direccion de cada
// cliente. Es "aproximado" porque el GPS solo manda un punto cada 15 segundos
// (INTERVALO_ENVIO_UBICACION_MS), asi que el margen de error normal es de varios
// minutos, no segundos exactos. Nunca debe poder bloquear ni retrasar el guardado
// de la visita: si algo falla (sin señal, sin recorrido guardado, etc.) simplemente
// no se calcula y queda vacio, sin romper nada mas.
async function calcularPermanenciaAproximada(managerId, lat, lng, horaFinISO, horaInicioMinISO) {
    try {
          const r = await fetch(`${API_UBICACION}?managerId=${encodeURIComponent(managerId)}`);
          if (!r.ok) return null;
          const datos = await r.json();
          const puntos = (datos.recorrido || [])
                .filter(p => p.ts <= horaFinISO && (!horaInicioMinISO || p.ts >= horaInicioMinISO))
                .sort((a, b) => a.ts.localeCompare(b.ts));
          if (puntos.length === 0) return null;

          // Vamos del punto mas reciente hacia atras: mientras el punto siga dentro
          // del radio de esta direccion, seguimos retrocediendo. El punto mas viejo
          // de esa racha (el primero que ya estaba cerca, sin haberse ido) es la
          // "hora de llegada" aproximada.
          let horaEntradaAprox = null;
          for (let i = puntos.length - 1; i >= 0; i--) {
                const distM = distanciaKm(puntos[i].lat, puntos[i].lng, lat, lng) * 1000;
                if (distM > RADIO_VISITA_METROS) break;
                horaEntradaAprox = puntos[i].ts;
          }
          if (!horaEntradaAprox) return null;

          const minutos = Math.max(0, Math.round((new Date(horaFinISO) - new Date(horaEntradaAprox)) / 60000));
          return { horaEntradaAprox, permanenciaMinutos: minutos };
    } catch (e) {
          return null;
    }
}

// Limite inferior razonable para buscar la "hora de llegada" de un cliente: no
// tiene sentido mirar puntos de GPS de antes de que terminara con el cliente
// anterior (ese tiempo es de camino, no de permanencia), ni de antes de que
// arrancara la jornada del dia.
function limiteInferiorPermanencia(idxRuta, manager) {
    if (idxRuta > 0) {
          const anterior = rutaOrdenada[idxRuta - 1];
          if (anterior && anterior.fechaHoraLlegada) return anterior.fechaHoraLlegada;
    }
    return (manager && manager.jornadaInicio) || null;
}

// ============================================================
// PARADAS NO PROGRAMADAS (lugares donde el manager se detuvo 5+ minutos que NO
// son ninguno de sus clientes asignados — ej. almuerzo, gasolina, trafico parado)
// ============================================================
// Agrupa el recorrido del dia en "tramos quietos": mientras el GPS no se aleje mas
// de RADIO_CLUSTER_PARADA_METROS del punto donde empezo el tramo, seguimos
// contando que es el mismo lugar. Si ese tramo dura UMBRAL_PARADA_MINUTOS o mas,
// es una "parada".
function agruparParadasDesdeRecorrido(puntos) {
    if (!puntos || puntos.length < 2) return [];
    const ordenados = [...puntos].sort((a, b) => a.ts.localeCompare(b.ts));
    const paradas = [];
    let inicio = 0;
    for (let i = 1; i <= ordenados.length; i++) {
          const esUltimo = i === ordenados.length;
          const sigueCerca = !esUltimo && distanciaKm(ordenados[inicio].lat, ordenados[inicio].lng, ordenados[i].lat, ordenados[i].lng) * 1000 <= RADIO_CLUSTER_PARADA_METROS;
          if (esUltimo || !sigueCerca) {
                const fin = i - 1;
                if (fin > inicio) {
                      const duracionMin = (new Date(ordenados[fin].ts) - new Date(ordenados[inicio].ts)) / 60000;
                      if (duracionMin >= UMBRAL_PARADA_MINUTOS) {
                            let sumLat = 0, sumLng = 0;
                            for (let j = inicio; j <= fin; j++) { sumLat += ordenados[j].lat; sumLng += ordenados[j].lng; }
                            const n = fin - inicio + 1;
                            paradas.push({
                                  lat: sumLat / n,
                                  lng: sumLng / n,
                                  horaInicio: ordenados[inicio].ts,
                                  horaFin: ordenados[fin].ts,
                                  duracionMinutos: Math.round(duracionMin)
                            });
                      }
                }
                inicio = i;
          }
    }
    return paradas;
}

// Convierte una coordenada en una direccion legible usando Nominatim (OpenStreetMap),
// un servicio gratuito. Si falla o no responde, devolvemos null sin romper nada —
// la parada igual queda registrada, solo que sin texto de direccion.
async function direccionAproximadaDesdeCoordenada(lat, lng) {
    try {
          const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1`);
          if (!r.ok) return null;
          const datos = await r.json();
          return datos.display_name || null;
    } catch (e) {
          return null;
    }
}

// Al terminar la jornada (cuando ya se gestionaron todos los clientes asignados —
// mismo momento en el que ya se guarda jornadaFin), revisamos todo el recorrido del
// dia para encontrar paradas de 5+ minutos que NO correspondan a ningun cliente
// asignado, y les buscamos la direccion. Se guardan en el manager para que salgan
// despues en el Excel. Es "mejor esfuerzo": si algo falla a mitad de camino, no
// rompe la jornada del manager ni bloquea nada de la app.
async function detectarYGuardarParadasNoProgramadas(manager) {
    try {
          const r = await fetch(`${API_UBICACION}?managerId=${encodeURIComponent(manager.id)}`);
          if (!r.ok) return;
          const datos = await r.json();
          const clustersCandidatos = agruparParadasDesdeRecorrido(datos.recorrido || []);
          if (clustersCandidatos.length === 0) return;

          const clientesConCoords = estado.clientes.filter(c => c.managerId === manager.id && c.lat && c.lng);
          const paradasNoProgramadas = clustersCandidatos.filter(parada =>
                !clientesConCoords.some(c => distanciaKm(parada.lat, parada.lng, c.lat, c.lng) * 1000 <= RADIO_VISITA_METROS)
          );
          if (paradasNoProgramadas.length === 0) return;

          // Nominatim pide no mandar mas de ~1 consulta por segundo, asi que las
          // buscamos una por una con una pequeña pausa entre cada una (normalmente
          // son 1-3 paradas por dia, nunca muchas).
          for (const parada of paradasNoProgramadas) {
                parada.direccionAprox = await direccionAproximadaDesdeCoordenada(parada.lat, parada.lng);
                await esperar(1100);
          }

          await actualizarEstado((est) => {
                const m = est.managers.find(x => x.id === manager.id);
                if (!m) return;
                const fecha = new Date().toISOString().slice(0, 10);
                const nuevas = paradasNoProgramadas.map(p => ({ fecha, ...p }));
                m.paradasNoProgramadas = [...(m.paradasNoProgramadas || []), ...nuevas].slice(-200);
          });
    } catch (e) {
          // Mejor esfuerzo: si algo de esto falla, no pasa nada mas.
    }
}

// Mejora una ruta ya armada (por "vecino mas cercano") deshaciendo cruces obvios en
// el camino, sin mover el punto de partida ni agregar/quitar clientes: solo cambia
// el ORDEN para que la distancia total sea mas corta. Es la tecnica clasica "2-opt":
// prueba, de a pares, si invertir un tramo del recorrido lo acorta; si lo acorta, lo
// invierte, y sigue probando hasta que ya no encuentra ninguna mejora (o hasta un
// tope de vueltas, para no trabar el celular si la cartera es enorme).
// Usa la misma distancia en linea recta que ya usaba el "vecino mas cercano"
// (distanciaKm), asi que no cuesta nada extra ni depende de ningun servicio externo.
function mejorarRutaDosOpt(puntoInicio, ruta) {
    if (!ruta || ruta.length < 4 || ruta.length > 400) return ruta; // muy corta (no hace falta) o muy grande (evita trabar el celular)

    const puntos = [puntoInicio, ...ruta]; // el punto de partida entra como "parada 0" ficticia
    const dist = (a, b) => distanciaKm(a.lat, a.lng, b.lat, b.lng);
    const TOPE_VUELTAS = 20;

    let mejoro = true;
    let vuelta = 0;
    while (mejoro && vuelta < TOPE_VUELTAS) {
          mejoro = false;
          vuelta++;
          for (let i = 1; i < puntos.length - 2; i++) {
                for (let j = i + 1; j < puntos.length - 1; j++) {
                          const a = puntos[i - 1], b = puntos[i], c = puntos[j], d = puntos[j + 1];
                          const distanciaActual = dist(a, b) + dist(c, d);
                          const distanciaNueva = dist(a, c) + dist(b, d);
                          if (distanciaNueva + 0.01 < distanciaActual) {
                                        const tramo = puntos.slice(i, j + 1).reverse();
                                        puntos.splice(i, tramo.length, ...tramo);
                                        mejoro = true;
                          }
                }
          }
    }
    return puntos.slice(1); // se quita la parada 0 ficticia, queda solo la lista de clientes
}

async function construirRuta(manager) {
    document.getElementById('rutaNombreManager').textContent = manager.nombre;

  // Los clientes ya visitados se ordenan por la hora real en que se gestionaron (no por el
  // orden en que estaban guardados internamente), para que el recorrido se vea tal como
  // realmente sucedio ese dia, en vez de saltar de un lado a otro sin sentido.
  const completados = estado.clientes
        .filter(c => c.managerId === manager.id && c.horaLlegada)
        .sort((a, b) => (a.fechaHoraLlegada || '').localeCompare(b.fechaHoraLlegada || ''));

  const pendientes = estado.clientes.filter(c =>
        c.managerId === manager.id && c.estatus !== 'retirado' && !c.horaLlegada && c.lat && c.lng
                                              );

  const pendientesSinCoords = estado.clientes.filter(c => c.managerId === manager.id && c.estatus !== 'retirado' && !c.horaLlegada && (!c.lat || !c.lng));

  // El punto de inicio que Omar le define al manager (ver definirPuntoInicio()) es
  // SOLO una referencia para que el orden inicial de la ruta salga mejor acomodado
  // (por eso se usa como "parada 0" al calcular el vecino mas cercano, mas abajo) —
  // NO es obligatorio para poder programar ni empezar la ruta. Si todavia no esta
  // definido, el manager igual puede arrancar: simplemente se arma el orden sin esa
  // referencia (ver mas abajo, donde se maneja el caso de no tener punto de inicio).

    // IMPORTANTE: el orden de los pendientes NO se recalcula desde cero cada vez que
    // se entra a la ruta. Antes, cada vez que la app se recargaba (por ejemplo, cuando
    // el manager toca "Ir con navegacion" para abrir Google Maps y despues vuelve, el
    // celular puede cerrar la app de fondo para ahorrar memoria y la app arranca de
    // nuevo desde cero), se volvia a calcular el "vecino mas cercano" desde la ultima
    // parada, y como ese calculo es sensible al punto de partida, el orden de las
    // casas que faltaban podia cambiar bastante de una vuelta a otra, dando la
    // sensacion de que la app "se saltaba" casas (ej. iba en la 5 y de repente
    // aparecia la 9). Ahora, una vez que a un cliente pendiente ya se le asigno un
    // numero de orden (c.ordenRuta, guardado en el servidor), ESE orden se reutiliza
    // siempre - PARA SIEMPRE, no solo por un dia - y nunca se reacomoda solo. Ese
    // numero de orden solo deja de existir cuando el cliente se borra de verdad
    // (vaciarCartera, eliminarManager) o cuando se le carga una cartera nueva a ese
    // manager (cargarCartera siempre reemplaza la lista completa por clientes nuevos
    // sin numero de orden todavia). Unicamente esos clientes nuevos (o uno agregado a
    // mano a mitad de ruta) se acomodan con vecino mas cercano y se agregan al final,
    // sin tocar el orden de lo que ya existia.
    let pendientesOrdenados = [];
    if (pendientes.length > 0) {
          const yaOrdenados = pendientes.filter(c => typeof c.ordenRuta === 'number').sort((a, b) => a.ordenRuta - b.ordenRuta);
          const sinOrden = pendientes.filter(c => typeof c.ordenRuta !== 'number');
          const ultimoCompletado = completados.length > 0 ? completados[completados.length - 1] : null;

          if (yaOrdenados.length === 0) {
                // Primera vez que se calcula la ruta de este cliente (cartera recien
                // cargada, o datos viejos de antes de este cambio que todavia no tienen
                // ordenRuta): se calcula TODO desde cero con vecino mas cercano + 2-opt,
                // empezando desde la ultima visita real si ya hubo alguna, o si no, desde
                // el punto de inicio fijo que definio el administrador (si lo definio).
                const punto0 = (ultimoCompletado && ultimoCompletado.lat != null && ultimoCompletado.lng != null)
                        ? { lat: ultimoCompletado.lat, lng: ultimoCompletado.lng }
                        : (manager.puntoInicio && manager.puntoInicio.lat != null && manager.puntoInicio.lng != null)
                                ? { lat: manager.puntoInicio.lat, lng: manager.puntoInicio.lng }
                                : null;
                const restantes = [...sinOrden];
                let punto = punto0;
                let puntoDePartida = punto0; // se guarda aparte porque "punto" va cambiando abajo
                if (!punto) {
                        // El punto de inicio es solo una referencia, no un requisito: si todavia
                        // no esta definido (y tampoco hubo ninguna visita previa hoy de la cual
                        // partir), igual armamos la ruta — simplemente arrancamos la cadena de
                        // "vecino mas cercano" desde el primer cliente pendiente tal cual viene,
                        // sin inventar ninguna referencia. En cuanto Omar le defina el punto de
                        // inicio, la proxima cartera nueva que se le cargue ya lo va a usar.
                        const primero = restantes.shift();
                        pendientesOrdenados.push(primero);
                        punto = { lat: primero.lat, lng: primero.lng };
                        puntoDePartida = punto;
                }
                while (restantes.length) {
                        let mejorIdx = 0, mejorDist = Infinity;
                        restantes.forEach((c, i) => {
                                const d = distanciaKm(punto.lat, punto.lng, c.lat, c.lng);
                                if (d < mejorDist) { mejorDist = d; mejorIdx = i; }
                        });
                        const [elegido] = restantes.splice(mejorIdx, 1);
                        pendientesOrdenados.push(elegido);
                        punto = { lat: elegido.lat, lng: elegido.lng };
                }
                // Segunda pasada: el "vecino mas cercano" de arriba a veces deja cruces raros
                // en el camino (ir, venir, volver a ir). Esta pasada "desenreda" esos cruces
                // sin cambiar el punto de partida ni agregar/quitar clientes, solo reacomoda
                // el orden para que el recorrido total sea mas corto. Ver mejorarRutaDosOpt().
                pendientesOrdenados = mejorarRutaDosOpt(puntoDePartida, pendientesOrdenados);
          } else if (sinOrden.length === 0) {
                // Ya se habia calculado el orden antes (sin importar si fue hoy, ayer o hace
                // una semana - el orden queda fijo hasta que se termine la ruta, se borre el
                // cliente o se cargue una cartera nueva): se reusa EXACTAMENTE el mismo orden
                // guardado en cada cliente (c.ordenRuta), sin recalcular nada, para que nunca
                // se le reordenen las casas que le faltan.
                pendientesOrdenados = yaOrdenados;
          } else {
                // Ya habia un orden calculado, pero aparecieron clientes nuevos sin orden
                // todavia (cartera adicional, o un cliente agregado a mano): los que YA
                // tenian orden se dejan exactamente como estaban, y los nuevos se acomodan
                // con vecino mas cercano empezando desde el ultimo punto de la secuencia ya
                // ordenada, agregandose al final sin mover nada de lo que ya existia.
                const ultimoYaOrdenado = yaOrdenados[yaOrdenados.length - 1];
                let punto = (ultimoYaOrdenado.lat != null && ultimoYaOrdenado.lng != null)
                        ? { lat: ultimoYaOrdenado.lat, lng: ultimoYaOrdenado.lng }
                        : (ultimoCompletado && ultimoCompletado.lat != null
                                ? { lat: ultimoCompletado.lat, lng: ultimoCompletado.lng }
                                : (manager.puntoInicio && manager.puntoInicio.lat != null && manager.puntoInicio.lng != null)
                                        ? { lat: manager.puntoInicio.lat, lng: manager.puntoInicio.lng }
                                        // Ultimo recurso (en la practica no deberia llegar hasta aca, porque
                                        // "pendientes" ya exige lat/lng): usamos el primer cliente nuevo como
                                        // su propia referencia, para no depender del punto de inicio.
                                        : { lat: sinOrden[0].lat, lng: sinOrden[0].lng });
                const restantes = [...sinOrden];
                const nuevosOrdenados = [];
                while (restantes.length) {
                        let mejorIdx = 0, mejorDist = Infinity;
                        restantes.forEach((c, i) => {
                                const d = distanciaKm(punto.lat, punto.lng, c.lat, c.lng);
                                if (d < mejorDist) { mejorDist = d; mejorIdx = i; }
                        });
                        const [elegido] = restantes.splice(mejorIdx, 1);
                        nuevosOrdenados.push(elegido);
                        punto = { lat: elegido.lat, lng: elegido.lng };
                }
                pendientesOrdenados = [...yaOrdenados, ...nuevosOrdenados];
          }
    }

  rutaOrdenada = [...completados, ...pendientesOrdenados, ...pendientesSinCoords];
    indiceClienteActual = completados.length;
    renderClienteActual();

    // Guardamos el numero de orden (1, 2, 3...) de esta ruta en cada cliente, para que
    // despues los Excel exportables (general y "Mi Excel") puedan mostrar los clientes en
    // este mismo orden.
    const ordenPorId = {};
    rutaOrdenada.forEach((c, i) => { ordenPorId[c.id] = i + 1; });

    // Lo aplicamos DE UNA VEZ sobre los datos que ya tenemos cargados en este celular
    // (estado.clientes), para que si el manager descarga su Excel inmediatamente
    // despues de entrar a su ruta, la descarga ya salga en este mismo orden sin tener
    // que esperar. Antes esto solo se guardaba de fondo en el servidor y, si el manager
    // descargaba muy rapido, la descarga podia salir desordenada porque el guardado
    // todavia no habia terminado.
    estado.clientes.forEach(c => {
        if (ordenPorId[c.id] !== undefined) c.ordenRuta = ordenPorId[c.id];
    });

    // Ademas lo guardamos de fondo en el servidor (para que quede disponible desde
    // otro celular o desde el Panel Admin). No bloqueamos la pantalla esperando a que
    // termine: el manager ya puede seguir trabajando mientras esto se guarda.
    actualizarEstado((est) => {
        est.clientes.forEach(c => {
            if (ordenPorId[c.id] !== undefined) c.ordenRuta = ordenPorId[c.id];
        });
    });
}

// ============================================================
// VISTA MANAGER — CLIENTE ACTUAL
// ============================================================
function totalCompletadosHoy(manager) {
    return estado.clientes.filter(c => c.managerId === manager.id && c.horaLlegada).length;
}

function renderClienteActual() {
    const manager = estado.managers.find(m => m.id === managerActivoId);
    const totalHoy = rutaOrdenada.length;
    const completados = totalCompletadosHoy(manager);
    document.getElementById('rutaProgreso').textContent = `${completados} de ${totalHoy} completadas`;
    document.getElementById('barraProgreso').style.width = totalHoy ? `${(completados/totalHoy)*100}%` : '0%';

  const cont = document.getElementById('contenidoRuta');
    const hayAnterior = indiceClienteActual > 0;

  if (indiceClienteActual >= rutaOrdenada.length) {
        if (!manager.jornadaFin) {
                manager.jornadaFin = new Date().toISOString();
                actualizarEstado((est) => {
                          const m = est.managers.find(x => x.id === manager.id);
                          if (m && !m.jornadaFin) m.jornadaFin = new Date().toISOString();
                });
                // Aprovechamos este mismo momento (recien termino toda su ruta de hoy)
                // para revisar su recorrido GPS del dia y detectar paradas de 5+ minutos
                // que no correspondan a ningun cliente asignado. Corre en segundo plano,
                // sin bloquear esta pantalla ni nada mas de lo que el manager esta viendo.
                detectarYGuardarParadasNoProgramadas(manager);
        }
        cont.innerHTML = `<div class="tarjeta vacio"><div class="vacio-emoji">🎉</div><h3>¡Terminaste tu ruta de hoy!</h3><p class="texto-suave">Buen trabajo. Cuando tengas cartera nueva, aparecerá aquí sola.</p>${hayAnterior ? `<button class="btn-texto" onclick="clienteAnterior()">⬅ Ver clientes visitados</button>` : ''}</div>`;
        return;
  }

  const c = rutaOrdenada[indiceClienteActual];
    const yaCompletado = !!c.horaLlegada;
    const etiquetas = { activo: '✅ Sigue activa', cita: '🟡 Cita efectiva', retirado: '🔴 No volver', no_atendio: '⚪ No atendió a la cita' };
    cont.innerHTML = `<div class="tarjeta-cliente"><span class="numero-visita">${yaCompletado ? `Cliente visitado · ${etiquetas[c.estatus] || ''}` : `Visita ${indiceClienteActual + 1} de ${rutaOrdenada.length}`}</span><div class="nombre-cliente">${c.nombre}</div>${c.codigo ? `<div class="direccion-cliente">🔖 Código: ${c.codigo}</div>` : ''}<div class="direccion-cliente">📍 ${c.direccion}${c.telefono ? ' · 📞 ' + c.telefono : ''}</div>${c.observaciones ? `<div class="direccion-cliente">📝 ${c.observaciones}</div>` : ''}<a class="btn btn-teal" style="display:block; margin-bottom:14px; text-decoration:none;" href="https://www.google.com/maps/dir/?api=1&destination=${c.direccion?encodeURIComponent(c.direccion):`${c.lat},${c.lng}`}" target="_blank">🧭 Ir con navegación</a><div class="opciones-visita"><button class="btn btn-verde" onclick="marcarEstatus('activo')">${yaCompletado ? 'Cambiar a: sigue activa' : 'Sigue activa'}</button><button class="btn btn-coral" onclick="marcarEstatus('no_atendio')">${yaCompletado ? 'Cambiar a: no atendió a la cita' : '⚪ No atendió a la cita'}</button><button class="btn btn-rojo" onclick="confirmarRetiro()">${yaCompletado ? 'Cambiar a: no volver' : 'No volver'}</button><button class="btn btn-ambar" onclick="abrirCalendarioYAgendar()">${yaCompletado ? 'Cambiar a: cita efectiva' : 'Cita efectiva'}</button></div><button class="btn-texto" onclick="toggleNotas()">📝 Notas (teléfono, observaciones)</button><div id="notasWrap"></div><div id="formCitaWrap"></div><div id="bloqueoUbicacionWrap"></div>${yaCompletado ? `<button class="btn-texto" style="color:var(--rojo);" onclick="borrarGestionCliente('${c.id}','ruta')">🗑️ Borrar gestión</button>` : ''}<div class="fila-2" style="margin-top:14px;">${hayAnterior ? `<button class="btn-texto" onclick="clienteAnterior()">⬅ Anterior</button>` : '<span></span>'}<button class="btn-texto" onclick="clienteSiguiente()">${yaCompletado ? 'Siguiente ➡' : 'Saltar, ver siguiente ➡'}</button></div></div>`;
}

function clienteAnterior() {
    if (indiceClienteActual > 0) {
          indiceClienteActual--;
          renderClienteActual();
    }
}

function clienteSiguiente() {
    if (indiceClienteActual < rutaOrdenada.length) {
          indiceClienteActual++;
          renderClienteActual();
    }
}

function toggleNotas() {
    const wrap = document.getElementById('notasWrap');
    if (wrap.innerHTML) { wrap.innerHTML = ''; return; }
    const c = rutaOrdenada[indiceClienteActual];
    wrap.innerHTML = `<div class="form-cita"><div><label>Teléfono</label><input type="tel" id="notaTelefono" class="input" value="${c.telefono ? c.telefono.replace(/"/g,'&quot;') : ''}" placeholder="Teléfono de contacto"></div><div><label>Observaciones</label><textarea id="notaObservaciones" class="textarea" style="min-height:70px;" placeholder="Notas...">${c.observaciones || ''}</textarea></div><button class="btn btn-violeta" onclick="guardarNotas()">Guardar nota</button></div>`;
}

async function guardarNotas() {
    const c = rutaOrdenada[indiceClienteActual];
    const telefono = document.getElementById('notaTelefono').value.trim();
    const observaciones = document.getElementById('notaObservaciones').value.trim();
    await actualizarEstado((est) => {
          const clienteReal = est.clientes.find(x => x.id === c.id);
          clienteReal.telefono = telefono;
          clienteReal.observaciones = observaciones;
    });
    const actualizado = estado.clientes.find(x => x.id === c.id);
    const idx = rutaOrdenada.findIndex(x => x.id === c.id);
    if (idx !== -1) rutaOrdenada[idx] = actualizado;
    renderClienteActual();
}

// Parte una direccion tipo "Calle, Ciudad, ST 12345" en sus piezas (calle, ciudad,
// estado, zip) para poder mandarlas por separado al calendario de Quantica360/GHL.
function partirDireccionUS(direccion) {
    if (!direccion) return { calle: '', ciudad: '', estado: '', zip: '' };
    const partes = direccion.split(',').map(p => p.trim()).filter(Boolean);
    if (partes.length >= 3) {
        const calle = partes[0];
        const ciudad = partes[1];
        const resto = partes[2];
        const match = resto.match(/^([A-Za-z]{2})\s+(\d{5}(-\d{4})?)/);
        if (match) {
            return { calle, ciudad, estado: match[1], zip: match[2] };
        }
        return { calle, ciudad, estado: resto, zip: '' };
    }
    if (partes.length === 2) {
        return { calle: partes[0], ciudad: partes[1], estado: '', zip: '' };
    }
    return { calle: direccion, ciudad: '', estado: '', zip: '' };
}

// Boton "Cita efectiva": abre el calendario de citas de Quantica360/GHL del manager
// (configurado por el admin en editarCalendarioManager) con el nombre y la direccion
// del cliente ya prellenados, para que el manager solo tenga que elegir dia y hora
// alli mismo. Luego marca al cliente como "cita" en la app.
function abrirCalendarioYAgendar() {
    const manager = estado.managers.find(m => m.id === managerActivoId);
    const c = rutaOrdenada[indiceClienteActual];
    if (!manager || !manager.calendarioUrl) {
        alert('Este manager todavia no tiene un link de calendario configurado. Pidele al administrador que lo agregue en el panel de administrador con el boton Calendario.');
        return;
    }
    const dir = partirDireccionUS(c.direccion || '');
    const params = new URLSearchParams({
        full_name: c.nombre || '',
        address: dir.calle,
        city: dir.ciudad,
        state: dir.estado,
        postal_code: dir.zip,
        country: 'US',
        // Nombre de quien agenda desde esta app. El formulario del calendario
        // de GHL lo guarda en el campo escondido "Cargado por" (clave de
        // consulta "cargado_por") y Gestion de Managers lo muestra como
        // "Fuente" de la cita: asi se distingue una cita conseguida por el
        // sub-gestor de una que entro directo por los calendarios de Omar.
        cargado_por: (manager.nombre || '').trim()
    });
    window.open(manager.calendarioUrl + '?' + params.toString(), '_blank');
    marcarEstatus('cita');
}

function confirmarRetiro() {
    const c = rutaOrdenada[indiceClienteActual];
    if (confirm(`¿Seguro que quieres marcar a "${c.nombre}" como no volver / retirado?`)) {
          marcarEstatus('retirado');
    }
}

// Antes de dejar marcar un resultado, confirmamos que el manager esta realmente
// cerca de la direccion del cliente (usando su GPS en ese momento), para que no se
// puedan marcar visitas sin haber ido. Si el cliente no tiene coordenadas guardadas
// no hay con que comparar, asi que en ese caso se deja pasar igual que antes.
// "opciones.forzado" se usa UNICAMENTE desde el atajo "vi en Google que es
// descartable" (confirmarDescarteRemoto), despues de que el manager ya escribio su
// nota — ahi se salta este chequeo a proposito.
async function marcarEstatus(tipo, opciones = {}) {
    const c = rutaOrdenada[indiceClienteActual];

    // "cita" (Cita efectiva) queda afuera de este chequeo a proposito: agendar una
    // cita se puede conseguir por telefono, sin que el manager tenga que estar
    // parado en la direccion — a diferencia de "sigue activa"/"no atendio"/"no
    // volver", que si describen algo que paso en persona en la puerta.
    if (!opciones.forzado && tipo !== 'cita' && c.lat && c.lng) {
          const miUbicacion = await obtenerUbicacion();
          const distanciaM = miUbicacion ? distanciaKm(miUbicacion.lat, miUbicacion.lng, c.lat, c.lng) * 1000 : null;
          if (distanciaM === null || distanciaM > RADIO_VISITA_METROS) {
                mostrarBloqueoPorUbicacion(tipo, distanciaM);
                return;
          }
    }
    ocultarBloqueoPorUbicacion();

    const horaTexto = horaAhora();
    const fechaISO = new Date().toISOString();
    const citaFecha = tipo === 'cita' ? (document.getElementById('citaFecha')?.value || '') : undefined;
    const citaHora = tipo === 'cita' ? (document.getElementById('citaHora')?.value || '') : undefined;
    const citaTelefono = tipo === 'cita' ? (document.getElementById('citaTelefono')?.value || '') : undefined;
    const citaObservaciones = tipo === 'cita' ? (document.getElementById('citaObservaciones')?.value || '') : undefined;

    // Lanzamos YA (sin esperar todavia) el calculo de "hora de llegada aproximada" y
    // "permanencia aproximada" a partir del recorrido GPS del dia. No tiene sentido
    // para "cita" (no exige estar fisicamente ahi, asi que no hay nada que medir).
    // Esto corre en paralelo y no debe demorar el avance inmediato a la siguiente
    // tarjeta (ver nota de "optimista" un poco mas abajo).
    const managerDeHoy = estado.managers.find(m => m.id === managerActivoId);
    const permanenciaPromise = (tipo !== 'cita' && c.lat && c.lng)
          ? calcularPermanenciaAproximada(managerActivoId, c.lat, c.lng, fechaISO, limiteInferiorPermanencia(indiceClienteActual, managerDeHoy))
          : Promise.resolve(null);

    // Antes, el manager se quedaba esperando en la pantalla hasta que el guardado
    // en el servidor terminara del todo (varios segundos), y recien ahi pasaba al
    // siguiente cliente. Ahora avanzamos la pantalla YA MISMO (optimista) y el
    // guardado real sigue pasando por detras con el mismo mecanismo de siempre
    // (actualizarEstado, sin tocarlo) — asi que la seguridad de los datos no cambia
    // en nada, solo deja de sentirse lento. Si el guardado de verdad falla, se
    // deshace el avance y se avisa, para no perder ni inventar ninguna gestion.
    const idxRuta = indiceClienteActual;
    const clienteOriginal = c;
    const copiaLocal = Object.assign({}, c, { estatus: tipo, horaLlegada: horaTexto, fechaHoraLlegada: fechaISO });
    if (tipo === 'cita') {
          copiaLocal.citaFecha = citaFecha;
          copiaLocal.citaHora = citaHora;
          copiaLocal.citaTelefono = citaTelefono;
          copiaLocal.citaObservaciones = citaObservaciones;
    }
    if (opciones.notaDescarte) {
          copiaLocal.observaciones = `[Descartado sin visita] ${opciones.notaDescarte}` + (c.observaciones ? ` — ${c.observaciones}` : '');
    }
    rutaOrdenada[idxRuta] = copiaLocal;
    indiceClienteActual++;
    renderClienteActual();

    // Para cuando llegamos aca, esta promesa ya corrio en paralelo casi todo el
    // tiempo que tomo el guardado de arriba, asi que normalmente ya esta lista.
    const datosPermanencia = await permanenciaPromise;

    const ok = await actualizarEstado((est) => {
          const clienteReal = est.clientes.find(x => x.id === c.id);
          clienteReal.estatus = tipo;
          clienteReal.horaLlegada = horaTexto;
          clienteReal.fechaHoraLlegada = fechaISO;
          if (tipo === 'cita') {
                    clienteReal.citaFecha = citaFecha;
                    clienteReal.citaHora = citaHora;
                    clienteReal.citaTelefono = citaTelefono;
                    clienteReal.citaObservaciones = citaObservaciones;
          }
          if (opciones.notaDescarte) {
                    clienteReal.observaciones = `[Descartado sin visita] ${opciones.notaDescarte}` + (clienteReal.observaciones && !clienteReal.observaciones.startsWith('[Descartado sin visita]') ? ` — ${clienteReal.observaciones}` : '');
          }
          if (datosPermanencia) {
                    clienteReal.horaEntradaAprox = datosPermanencia.horaEntradaAprox;
                    clienteReal.permanenciaMinutos = datosPermanencia.permanenciaMinutos;
          }
    });

    if (!ok) {
            // No se pudo guardar de verdad: deshacemos el avance para no perder ni
            // inventar ninguna gestion, y avisamos para que se intente otra vez.
            rutaOrdenada[idxRuta] = clienteOriginal;
            indiceClienteActual = idxRuta;
            renderClienteActual();
            alert('No se pudo guardar esta gestion. Revisa tu conexion e intenta de nuevo tocando el mismo boton.');
            return;
    }

    // Ya quedo guardado de verdad en el servidor. Sincronizamos con la copia real
    // (por si el servidor agrego algo mas) sin mover al manager de donde ya esta.
    const actualizado = estado.clientes.find(x => x.id === c.id);
    if (actualizado) {
          const idxAhora = rutaOrdenada.findIndex(x => x.id === c.id);
          if (idxAhora !== -1) rutaOrdenada[idxAhora] = actualizado;
    }
}

// Pantallita que aparece dentro de la tarjeta del cliente cuando no se pudo
// confirmar que el manager esta cerca (muy lejos, GPS apagado/sin permiso, o sin
// señal). Da dos salidas: reintentar (por si el GPS solo necesitaba un momento
// para ubicarse bien) o el atajo de descartar sin haber ido.
function mostrarBloqueoPorUbicacion(tipo, distanciaM) {
    const wrap = document.getElementById('bloqueoUbicacionWrap');
    if (!wrap) return;
    const texto = (typeof distanciaM === 'number')
          ? `Estás a ${distanciaM >= 1000 ? (distanciaM/1000).toFixed(1) + ' km' : Math.round(distanciaM) + ' m'} de esta dirección.`
          : 'No pudimos confirmar tu ubicación (revisa que el permiso de ubicación esté activado).';
    wrap.innerHTML = `<div class="tarjeta" style="border:2px solid var(--rojo);"><p style="font-weight:600; margin:0 0 8px;">📍 Para marcar esta visita necesitas estar cerca de la dirección</p><p class="texto-suave" style="margin:0 0 10px;">${texto} Acércate un poco más o inténtalo de nuevo.</p><div class="fila-2"><button class="btn-chico btn-teal" onclick="marcarEstatus('${tipo}')">🔄 Reintentar</button><button class="btn-chico btn-ambar" onclick="mostrarFormularioDescarte('${tipo}')">🧭 Vi en Google que es descartable</button></div></div>`;
}

function ocultarBloqueoPorUbicacion() {
    const wrap = document.getElementById('bloqueoUbicacionWrap');
    if (wrap) wrap.innerHTML = '';
}

// Atajo para cuando el manager, SIN ir fisicamente, ya pudo ver (por ejemplo en
// Google Maps/Street View) que esa direccion no vale la pena visitar (lote vacio,
// es un negocio, casa demolida, etc.). Pide una nota corta obligatoria para que
// quede registrado el motivo (se guarda en las Observaciones del cliente, asi que
// aparece en el Excel de siempre) y marca al cliente como "No volver".
function mostrarFormularioDescarte(tipo) {
    const wrap = document.getElementById('bloqueoUbicacionWrap');
    if (!wrap) return;
    wrap.innerHTML = `<div class="tarjeta" style="border:2px solid var(--ambar);"><p style="font-weight:600; margin:0 0 8px;">🧭 Vi en Google que es descartable</p><p class="texto-suave" style="margin:0 0 8px;">Escribe en una línea por qué (ej. "lote vacío", "es un negocio", "casa demolida"). Esto queda guardado para que el administrador lo pueda revisar.</p><textarea id="notaDescarteTexto" class="input" rows="2" placeholder="Motivo..."></textarea><div class="fila-2" style="margin-top:10px;"><button class="btn-chico" style="background:#eee;" onclick="ocultarBloqueoPorUbicacion()">Cancelar</button><button class="btn-chico btn-rojo" onclick="confirmarDescarteRemoto()">Confirmar descarte</button></div></div>`;
}

function confirmarDescarteRemoto() {
    const texto = (document.getElementById('notaDescarteTexto')?.value || '').trim();
    if (!texto) {
          alert('Escribe una nota corta del motivo antes de confirmar.');
          return;
    }
    marcarEstatus('retirado', { forzado: true, notaDescarte: texto });
}

// Borra la gestion ya puesta a un cliente y lo deja "pendiente" otra vez, como si
// nadie lo hubiera visitado. Solo borra el resultado de la visita (estatus, hora,
// datos de la cita) — el telefono y las observaciones de notas NO se tocan, porque
// esos datos de contacto se guardan aparte y a Omar le sirve conservarlos.
// Funciona desde dos lugares: la tarjeta de la ruta (origen='ruta') y la lista de
// "Mi reporte" (origen='reporte'), asi que busca al cliente por id en vez de usar
// el indice de la ruta.
async function borrarGestionCliente(clienteId, origen) {
    const c = estado.clientes.find(x => x.id === clienteId);
    if (!c) return;
    if (!confirm(`¿Seguro que quieres borrar la gestión de "${c.nombre}"? Volverá a quedar pendiente. (El teléfono y las notas no se borran.)`)) return;

    const ok = await actualizarEstado((est) => {
          const clienteReal = est.clientes.find(x => x.id === clienteId);
          if (!clienteReal) return;
          clienteReal.estatus = 'pendiente';
          clienteReal.horaLlegada = '';
          clienteReal.fechaHoraLlegada = '';
          clienteReal.citaFecha = '';
          clienteReal.citaHora = '';
          clienteReal.citaTelefono = '';
          clienteReal.citaObservaciones = '';
    });

    if (!ok) {
          alert('No se pudo borrar la gestion. Revisa tu conexion e intenta de nuevo tocando el mismo boton.');
          return;
    }

    if (origen === 'ruta') {
          const actualizado = estado.clientes.find(x => x.id === clienteId);
          const idx = rutaOrdenada.findIndex(x => x.id === clienteId);
          if (idx !== -1) rutaOrdenada[idx] = actualizado;
          renderClienteActual();
    } else {
          verMiReporte(managerReporteId, origenReporte);
    }
}

// ============================================================
// VISTA MANAGER — MAPA COMPLETO
// ============================================================
function irAVistaMapa() {
    mostrarPantalla('pantallaMapaCompleto');
    document.getElementById('mapaResumen').textContent =
          `${rutaOrdenada.length} paradas pendientes en tu recorrido`;

  setTimeout(() => {
        if (mapaLeaflet) { mapaLeaflet.remove(); mapaLeaflet = null; }
        if (rutaOrdenada.length === 0) return;

                 mapaLeaflet = L.map('mapaGrande');
        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
                attribution: '&copy; OpenStreetMap'
        }).addTo(mapaLeaflet);

                 const conCoords = rutaOrdenada.filter(c => c.lat && c.lng); const puntos = conCoords.map(c => [c.lat, c.lng]);

                 // Si varios clientes caen EXACTAMENTE en el mismo punto (por ejemplo porque
                 // su direccion no se pudo geocodificar con precision y la app uso un punto
                 // aproximado), sus pines quedarian apilados uno encima del otro y solo se
                 // veria el de arriba — dando la sensacion de que la ruta "salta" numeros.
                 // Para evitarlo, a los que comparten el mismo punto los separamos un poquito
                 // en circulo (como los aros olimpicos: superpuestos pero cada uno visible y
                 // tocable) SOLO para dibujar el pin. Esto no cambia el lat/lng real del
                 // cliente en ningun otro lado de la app (ni en "Ir con navegacion", que usa
                 // la direccion escrita, no estas coordenadas).
                 const gruposPorCoord = {};
                 conCoords.forEach((c, i) => {
                         const clave = `${c.lat.toFixed(5)},${c.lng.toFixed(5)}`;
                         if (!gruposPorCoord[clave]) gruposPorCoord[clave] = [];
                         gruposPorCoord[clave].push(i);
                 });
                 const coordsParaPin = conCoords.map(c => ({ lat: c.lat, lng: c.lng }));
                 Object.values(gruposPorCoord).forEach(indices => {
                         if (indices.length < 2) return;
                         const radioMetros = Math.min(8 + (indices.length - 1) * 2, 20);
                         const latBase = conCoords[indices[0]].lat;
                         const radioLat = radioMetros / 111320;
                         const radioLng = radioMetros / (111320 * Math.cos(latBase * Math.PI / 180));
                         indices.forEach((idx, pos) => {
                                 const angulo = (2 * Math.PI * pos / indices.length) - Math.PI / 2;
                                 coordsParaPin[idx] = {
                                         lat: conCoords[idx].lat + radioLat * Math.sin(angulo),
                                         lng: conCoords[idx].lng + radioLng * Math.cos(angulo)
                                 };
                         });
                 });

        conCoords.forEach((c, i) => {
                // Bolita verde si el cliente ya fue visitado/gestionado hoy (tiene horaLlegada,
                // igual que en "completados" de construirRuta()); roja si todavia esta pendiente.
                const visitado = !!c.horaLlegada;
                const icono = L.divIcon({
                          className: '',
                          html: `<div class="numero-pin${visitado ? ' visitado' : ''}">${i + 1}</div>`,
                          iconSize: [30, 30]
                });
                // El boton "Continuar desde aqui" solo cambia cual es tu cliente actual en la
                // pantalla de ruta (indiceClienteActual) — no toca ninguna gestion ya guardada
                // ni cambia el orden de nadie, asi que se puede usar libremente sin riesgo.
                L.marker([coordsParaPin[i].lat, coordsParaPin[i].lng], { icon: icono }).addTo(mapaLeaflet).bindPopup(`<b>${c.nombre}</b>${c.codigo ? ` <span style="color:#888;">(${c.codigo})</span>` : ''}<br>${c.direccion}<br><span style="font-weight:600; color:${visitado ? '#22C55E' : '#EF4444'};">${visitado ? '✅ Ya gestionado' : '🔴 Pendiente'}</span><br><button class="btn-texto" style="margin-top:6px;" onclick="continuarDesdeCliente('${c.id}')">➡ Continuar desde aquí</button>`);
        });

                 L.polyline(puntos, { color: '#7C5CFF', weight: 3, dashArray: '6 8' }).addTo(mapaLeaflet);
        if (puntos.length > 0) mapaLeaflet.fitBounds(puntos, { padding: [30, 30] });
  }, 50);
}

function volverAVistaRuta() { mostrarPantalla('pantallaRuta'); }

// ============================================================
// ADMIN/SUPERVISOR — UBICACION EN VIVO DE UN MANAGER
// ============================================================
// Muestra, en un mapa, la ruta de ese manager (igual que irAVistaMapa, incluyendo
// el mismo arreglo de "separar en circulo" cuando varias casas comparten la misma
// coordenada) MAS un punto de su posicion actual y una linea de OTRO color con su
// recorrido reciente, actualizandose solos cada varios segundos mientras esta
// pantalla este abierta. Esto NUNCA toca ni recalcula la ruta del manager — es
// solo para mirar, en tiempo real, por donde anda.
let origenUbicacionVivo = null;
let intervaloUbicacionVivo = null;
let mapaUbicacionVivoLeaflet = null;
let marcadorUbicacionVivoActual = null;
let lineaUbicacionVivoRecorrido = null;
let ultimaPosicionVivaConocida = null; // {lat,lng} del ultimo punto actual recibido, para el boton de "Ver direccion aproximada"
const INTERVALO_REFRESCO_UBICACION_VIVO_MS = 12000;

function clientesConRutaDe(managerId) {
    // Mismo criterio de "pendientes" que usa construirRuta(), para que el mapa en
    // vivo muestre exactamente los mismos numeros que ve el manager en su celular.
    return estado.clientes
          .filter(c => c.managerId === managerId && c.estatus !== 'retirado' && !c.horaLlegada && c.lat && c.lng)
          .sort((a, b) => (a.ordenRuta ?? 9e9) - (b.ordenRuta ?? 9e9));
}

async function verUbicacionEnVivo(managerId, origen) {
    origenUbicacionVivo = origen;
    const manager = estado.managers.find(m => m.id === managerId);
    document.getElementById('ubicacionVivoNombre').textContent = manager ? manager.nombre : 'Manager';
    document.getElementById('ubicacionVivoEstado').textContent = 'Ubicación en vivo — buscando…';
    mostrarPantalla('pantallaUbicacionVivo');

    ultimaPosicionVivaConocida = null;
    const direccionVivoWrap = document.getElementById('direccionVivoResultado');
    if (direccionVivoWrap) direccionVivoWrap.textContent = '';

    setTimeout(() => {
          if (mapaUbicacionVivoLeaflet) { mapaUbicacionVivoLeaflet.remove(); mapaUbicacionVivoLeaflet = null; }
          marcadorUbicacionVivoActual = null;
          lineaUbicacionVivoRecorrido = null;

          mapaUbicacionVivoLeaflet = L.map('mapaUbicacionVivo');
          L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '&copy; OpenStreetMap' }).addTo(mapaUbicacionVivoLeaflet);

          const clientesConRuta = clientesConRutaDe(managerId);
          const puntos = clientesConRuta.map(c => [c.lat, c.lng]);

          // Mismo arreglo "en circulo" que irAVistaMapa() para cuando varios clientes
          // comparten exactamente el mismo punto (ver nota ahi mismo).
          const gruposPorCoord = {};
          clientesConRuta.forEach((c, i) => {
                const clave = `${c.lat.toFixed(5)},${c.lng.toFixed(5)}`;
                if (!gruposPorCoord[clave]) gruposPorCoord[clave] = [];
                gruposPorCoord[clave].push(i);
          });
          const coordsParaPin = clientesConRuta.map(c => ({ lat: c.lat, lng: c.lng }));
          Object.values(gruposPorCoord).forEach(indices => {
                if (indices.length < 2) return;
                const radioMetros = Math.min(8 + (indices.length - 1) * 2, 20);
                const latBase = clientesConRuta[indices[0]].lat;
                const radioLat = radioMetros / 111320;
                const radioLng = radioMetros / (111320 * Math.cos(latBase * Math.PI / 180));
                indices.forEach((idx, pos) => {
                      const angulo = (2 * Math.PI * pos / indices.length) - Math.PI / 2;
                      coordsParaPin[idx] = {
                            lat: clientesConRuta[idx].lat + radioLat * Math.sin(angulo),
                            lng: clientesConRuta[idx].lng + radioLng * Math.cos(angulo)
                      };
                });
          });
          clientesConRuta.forEach((c, i) => {
                const icono = L.divIcon({ className: '', html: `<div class="numero-pin">${i + 1}</div>`, iconSize: [30, 30] });
                L.marker([coordsParaPin[i].lat, coordsParaPin[i].lng], { icon: icono }).addTo(mapaUbicacionVivoLeaflet)
                      .bindPopup(`<b>${c.nombre}</b><br>${c.direccion}`);
          });
          if (puntos.length > 1) L.polyline(puntos, { color: '#7C5CFF', weight: 3, dashArray: '6 8' }).addTo(mapaUbicacionVivoLeaflet);
          if (puntos.length > 0) mapaUbicacionVivoLeaflet.fitBounds(puntos, { padding: [30, 30] });
          else mapaUbicacionVivoLeaflet.setView([0, 0], 2);

          actualizarUbicacionVivoEnMapa(managerId);
    }, 50);

    if (intervaloUbicacionVivo) clearInterval(intervaloUbicacionVivo);
    intervaloUbicacionVivo = setInterval(() => actualizarUbicacionVivoEnMapa(managerId), INTERVALO_REFRESCO_UBICACION_VIVO_MS);
}

// Trae la posicion actual + recorrido de hoy de ese manager y los dibuja/actualiza
// en el mapa (punto de otro color para la posicion actual, linea naranja para el
// recorrido — bien distinta de la linea morada punteada, que es la ruta planeada).
async function actualizarUbicacionVivoEnMapa(managerId) {
    if (!mapaUbicacionVivoLeaflet) return;
    let datos;
    try {
          const r = await fetch(`${API_UBICACION}?managerId=${encodeURIComponent(managerId)}`);
          datos = await r.json();
    } catch (e) {
          return; // sin señal ahora mismo: se intenta de nuevo en el proximo refresco, no rompe nada
    }
    if (!mapaUbicacionVivoLeaflet) return; // la pantalla se pudo haber cerrado mientras esperabamos la respuesta

    const estadoTxt = document.getElementById('ubicacionVivoEstado');
    if (datos && datos.actual) {
          const minutos = Math.round((Date.now() - new Date(datos.actual.ts).getTime()) / 60000);
          if (estadoTxt) estadoTxt.textContent = minutos <= 1 ? 'Ubicación en vivo — actualizado recién' : `Ubicación en vivo — hace ${minutos} min`;

          const posActual = [datos.actual.lat, datos.actual.lng];
          ultimaPosicionVivaConocida = { lat: datos.actual.lat, lng: datos.actual.lng };
          if (!marcadorUbicacionVivoActual) {
                const iconoVivo = L.divIcon({ className: '', html: `<div class="punto-ubicacion-vivo"></div>`, iconSize: [22, 22] });
                marcadorUbicacionVivoActual = L.marker(posActual, { icon: iconoVivo, zIndexOffset: 1000 }).addTo(mapaUbicacionVivoLeaflet).bindPopup('Posición actual');
          } else {
                marcadorUbicacionVivoActual.setLatLng(posActual);
          }
    } else {
          if (estadoTxt) estadoTxt.textContent = 'Todavía no hay ubicación reciente de este manager (no tiene la app abierta ahora mismo).';
    }

    if (datos && Array.isArray(datos.recorrido) && datos.recorrido.length > 1) {
          const puntosRecorrido = datos.recorrido.map(p => [p.lat, p.lng]);
          if (!lineaUbicacionVivoRecorrido) {
                lineaUbicacionVivoRecorrido = L.polyline(puntosRecorrido, { color: '#F59E0B', weight: 4 }).addTo(mapaUbicacionVivoLeaflet);
          } else {
                lineaUbicacionVivoRecorrido.setLatLngs(puntosRecorrido);
          }
    }
}

// Boton "Ver direccion aproximada": a diferencia del punto en el mapa (que se
// actualiza solo cada 12s), esto NO se busca automaticamente — solo cuando el
// administrador/supervisor lo pide, con una sola consulta puntual. Asi evitamos
// que el texto de la direccion este "parpadeando"/cambiando todo el rato mientras
// el manager se mueve, y no gastamos consultas de mas al servicio de mapas.
async function verDireccionAproximada() {
    const wrap = document.getElementById('direccionVivoResultado');
    if (!wrap) return;
    if (!ultimaPosicionVivaConocida) {
          wrap.textContent = 'Todavía no hay una ubicación reciente para buscar su dirección.';
          return;
    }
    wrap.textContent = 'Buscando dirección…';
    const direccion = await direccionAproximadaDesdeCoordenada(ultimaPosicionVivaConocida.lat, ultimaPosicionVivaConocida.lng);
    wrap.textContent = direccion || 'No se pudo obtener la dirección en este momento. Intenta de nuevo.';
}

function volverDeUbicacionVivo() {
    if (intervaloUbicacionVivo) { clearInterval(intervaloUbicacionVivo); intervaloUbicacionVivo = null; }
    if (mapaUbicacionVivoLeaflet) { mapaUbicacionVivoLeaflet.remove(); mapaUbicacionVivoLeaflet = null; }
    marcadorUbicacionVivoActual = null;
    lineaUbicacionVivoRecorrido = null;
    ultimaPosicionVivaConocida = null;
    if (origenUbicacionVivo === 'equipo') {
          mostrarPantalla('pantallaEquipo');
    } else {
          renderPanelAdmin();
          mostrarPantalla('pantallaAdmin');
    }
}

// Deja que el manager, viendo el mapa con toda su ruta del dia, elija manualmente
// desde cual cliente quiere seguir trabajando (por ejemplo si ya lo atendio por su
// cuenta, o si prefiere seguir un orden distinto en ese momento). Esto SOLO cambia
// cual es "el cliente actual" en la pantalla de ruta (indiceClienteActual) — no
// marca a nadie como gestionado, no borra nada y no reordena la ruta guardada, asi
// que se puede usar sin ningun riesgo ni perjuicio.
function continuarDesdeCliente(clienteId) {
    const idx = rutaOrdenada.findIndex(x => x.id === clienteId);
    if (idx === -1) return;
    indiceClienteActual = idx;
    volverAVistaRuta();
    renderClienteActual();
}

// ============================================================
// VISTA MANAGER — MI REPORTE
// ============================================================
function verMiReporte(managerId, origen) {
        managerReporteId = managerId || managerActivoId;
        origenReporte = origen || 'saludo';
        const manager = estado.managers.find(m => m.id === managerReporteId);
        if (!manager) return;
        document.getElementById('reporteManagerNombre').textContent = manager.nombre;
        const clientesM = estado.clientes.filter(c => c.managerId === manager.id);

        const { gestionados, porGestionar, citas, retirados } = contarGestion(clientesM);

        document.getElementById('reporteDona').setAttribute('style', `width:64px;height:64px;border-radius:50%;flex-shrink:0;${donaEstilo(clientesM)}`);
        document.getElementById('reporteResumenTexto').textContent = `${clientesM.length} clientes en total - ${gestionados} gestionados - ${porGestionar} por gestionar - ${citas} citas - ${retirados} no volver`;
        const reporteSemaforoEl = document.getElementById('reporteSemaforo');
        if (reporteSemaforoEl) reporteSemaforoEl.innerHTML = semaforoHTML(manager, clientesM, 'semaforo-reporte-detalle');

        const efectividad = tasaEfectividad(clientesM);
        const dias = diasActivaCartera(clientesM);
        const ritmo = clientesPorDia(clientesM);
        const fechaFin = fechaEstimadaFin(clientesM);
        const vencimientoTxt = manager.fechaVencimiento ? ` &nbsp;·&nbsp; <b>Vencimiento:</b> ${formatearFechaSimple(manager.fechaVencimiento)}` : '';
        const statsEl = document.getElementById('reporteStatsTexto');
        if (statsEl) statsEl.innerHTML = `<b>Efectividad:</b> ${efectividad != null ? efectividad + '%' : 'Sin datos aun'} &nbsp;·&nbsp; <b>Dias activa:</b> ${dias} &nbsp;·&nbsp; <b>Clientes/dia:</b> ${ritmo.toFixed(1)} &nbsp;·&nbsp; <b>Fin estimado:</b> ${fechaFin || 'Sin datos aun'}${vencimientoTxt}`;

        const etiquetas = { pendiente: 'Pendiente', activo: 'Sigue activa', cita: 'Cita efectiva', retirado: 'No volver', no_atendio: 'No atendió a la cita' };
        const opcionesGestion = [
                    { valor: 'activo', texto: 'Sigue activa' },
                    { valor: 'no_atendio', texto: 'No atendió a la cita' },
                    { valor: 'cita', texto: 'Cita efectiva' },
                    { valor: 'retirado', texto: 'No volver' }
        ];
        // Mismo orden que el mapa y el Excel: el de la ruta (c.ordenRuta), no el de
        // "gestionado mas reciente primero" que tenia antes. Asi las tres vistas
        // (mapa, Excel, esta lista) siempre coinciden.
        const ordenados = ordenarPorRuta(clientesM);

        document.getElementById('listaReporteManager').innerHTML = ordenados.map(c => {
                    const fecha = c.fechaHoraLlegada ? formatearFechaHora(c.fechaHoraLlegada) : 'Sin gestionar aun';
                    let detalleCita = '';
                    if (c.estatus === 'cita' && (c.citaFecha || c.citaHora || c.citaTelefono)) {
                                    const telefonoTxt = c.citaTelefono ? ` · Tel: ${c.citaTelefono}` : '';
                                    detalleCita = ` - Cita: ${c.citaFecha || ''} ${c.citaHora || ''}`.trim() + telefonoTxt;
                    }
                    // Circulitos de radio para cambiar la gestion sin salir de la lista. Cada
                    // circulito representa una opcion posible; el que corresponde al estatus
                    // actual del cliente aparece ya marcado.
                    const radios = opcionesGestion.map(op =>
                                `<label><input type="radio" name="gestion_${c.id}" ${c.estatus === op.valor ? 'checked' : ''} onclick="seleccionarGestionReporte('${c.id}','${op.valor}',this)"> ${op.texto}</label>`
                    ).join('');
                    const botonBorrar = c.horaLlegada ? `<button class="chip-link" style="background:#FCE4E4; color:#8A1F1F;" onclick="borrarGestionCliente('${c.id}','reporte')">🗑️ Borrar gestión</button>` : '';
                    return `<div class="fila-manager" style="flex-wrap:wrap; row-gap:10px;"><div class="fila-manager-info"><span class="fila-manager-nombre">${c.nombre}${c.codigo ? ` <span style="font-weight:normal; color:#888;">· ${c.codigo}</span>` : ''}</span><span class="fila-manager-meta">📍 ${c.direccion || ''}</span><span class="fila-manager-meta">${etiquetas[c.estatus] || c.estatus} - ${fecha}${detalleCita}</span></div><div class="fila-manager-gestion">${radios}${botonBorrar}</div><div id="citaFormReporte_${c.id}" style="width:100%;"></div></div>`;
        }).join('');

        mostrarPantalla('pantallaReporteManager');
}

// Cuando el manager toca uno de los circulitos de "Mi reporte" para cambiar la
// gestion de un cliente directamente desde la lista (sin entrar a la ruta paso a
// paso). "Cita efectiva" abre un formulario chiquito para pedir fecha/hora/telefono
// antes de guardar. "No volver" pide confirmacion antes de guardar, igual que en la
// ruta normal; si el manager cancela, se vuelve a dibujar la lista para que el
// circulito regrese a la opcion que tenia antes.
async function seleccionarGestionReporte(clienteId, nuevoEstatus, inputEl) {
    const c = estado.clientes.find(x => x.id === clienteId);
    if (!c) return;

    if (nuevoEstatus === 'retirado') {
          if (!confirm(`¿Seguro que quieres marcar a "${c.nombre}" como no volver / retirado?`)) {
                    verMiReporte(managerReporteId, origenReporte);
                    return;
          }
          await guardarGestionReporte(clienteId, 'retirado');
          return;
    }

    if (nuevoEstatus === 'cita') {
          mostrarFormCitaReporte(clienteId);
          return;
    }

    await guardarGestionReporte(clienteId, nuevoEstatus);
}

async function guardarGestionReporte(clienteId, tipo, extra) {
    const horaTexto = horaAhora();
    const fechaISO = new Date().toISOString();
    const ok = await actualizarEstado((est) => {
          const clienteReal = est.clientes.find(x => x.id === clienteId);
          if (!clienteReal) return;
          clienteReal.estatus = tipo;
          clienteReal.horaLlegada = horaTexto;
          clienteReal.fechaHoraLlegada = fechaISO;
          if (tipo === 'cita' && extra) {
                    clienteReal.citaFecha = extra.citaFecha;
                    clienteReal.citaHora = extra.citaHora;
                    clienteReal.citaTelefono = extra.citaTelefono;
                    clienteReal.citaObservaciones = extra.citaObservaciones;
          }
    });

    if (!ok) {
          alert('No se pudo guardar esta gestion. Revisa tu conexion e intenta de nuevo tocando el mismo circulito.');
          return;
    }

    verMiReporte(managerReporteId, origenReporte);
}

function mostrarFormCitaReporte(clienteId) {
    const wrap = document.getElementById(`citaFormReporte_${clienteId}`);
    if (!wrap) return;
    if (wrap.innerHTML) { wrap.innerHTML = ''; return; }
    wrap.innerHTML = `<div class="form-cita"><div class="fila-2"><div><label>Día</label><input type="date" id="citaFechaReporte_${clienteId}" class="input"></div><div><label>Hora</label><input type="time" id="citaHoraReporte_${clienteId}" class="input"></div></div><div><label>Teléfono</label><input type="tel" id="citaTelefonoReporte_${clienteId}" class="input" placeholder="Teléfono de contacto"></div><div><label>Observaciones</label><textarea id="citaObservacionesReporte_${clienteId}" class="textarea" style="min-height:60px;" placeholder="Notas de la cita..."></textarea></div><button class="btn btn-ambar" onclick="guardarCitaDesdeReporte('${clienteId}')">Guardar cita y completar</button></div>`;
}

async function guardarCitaDesdeReporte(clienteId) {
    const extra = {
          citaFecha: document.getElementById(`citaFechaReporte_${clienteId}`)?.value || '',
          citaHora: document.getElementById(`citaHoraReporte_${clienteId}`)?.value || '',
          citaTelefono: document.getElementById(`citaTelefonoReporte_${clienteId}`)?.value || '',
          citaObservaciones: document.getElementById(`citaObservacionesReporte_${clienteId}`)?.value || ''
    };
    await guardarGestionReporte(clienteId, 'cita', extra);
}

function volverDeReporte() {
        if (origenReporte === 'admin') {
                    renderPanelAdmin();
                    mostrarPantalla('pantallaAdmin');
        } else if (origenReporte === 'ruta') {
                    mostrarPantalla('pantallaRuta');
        } else if (origenReporte === 'equipo') {
                    mostrarPantalla('pantallaEquipo');
        } else {
                    mostrarPantalla('pantallaSaludo');
        }
}

async function descargarMiExcel() {
      const manager = estado.managers.find(m => m.id === managerReporteId);
      if (!manager) return;
      const clientesM = ordenarPorRuta(estado.clientes.filter(c => c.managerId === manager.id));
      const filas = clientesM.map((c, idx) => {
              const { calle, ciudad } = separarDireccion(c.direccion);
              return {
              Orden: idx + 1,
              Codigo: c.codigo || '',
              Estatus: c.estatus,
              Nombre: c.nombre,
              Direccion: calle,
              Ciudad: ciudad,
              Telefono: c.telefono,
              'Fecha de gestion': formatearSoloFecha(c.fechaHoraLlegada), 'Hora de gestion': formatearSoloHora(c.fechaHoraLlegada),
              'Fecha cita': c.citaFecha || '',
              'Hora cita': c.citaHora || '',
              'Telefono cita': c.citaTelefono || '',
              'Observaciones cita': c.citaObservaciones || '',
              'Hora de llegada aprox.': c.horaEntradaAprox ? formatearSoloHora(c.horaEntradaAprox) : '',
              'Permanencia aprox. (min)': (typeof c.permanenciaMinutos === 'number') ? c.permanenciaMinutos : '',
              Observaciones: c.observaciones || ''
              };
      });
      const wb = new ExcelJS.Workbook();
      const hoja = wb.addWorksheet(nombreHojaSeguro(manager.nombre) || 'Mi reporte');
      const filaTabla = insertarGrafico3DEnHoja(wb, hoja, clientesM, manager.nombre, { manager });
      escribirTablaDesdeObjetos(hoja, filaTabla, filas);

      const paradasNoProgramadas = (manager.paradasNoProgramadas || []).map(p => ({
              Fecha: formatearSoloFecha(p.horaInicio),
              'Hora inicio': formatearSoloHora(p.horaInicio),
              'Hora fin': formatearSoloHora(p.horaFin),
              'Duracion (min)': p.duracionMinutos,
              'Direccion aproximada': p.direccionAprox || 'No disponible'
      }));
      if (paradasNoProgramadas.length === 0) paradasNoProgramadas.push({ Aviso: 'No se detectaron paradas no programadas de 5+ minutos.' });
      const hojaParadas = wb.addWorksheet('Paradas no programadas');
      escribirTablaDesdeObjetos(hojaParadas, 1, paradasNoProgramadas);

      await descargarWorkbook(wb, `Reporte_${manager.nombre.replace(/\s+/g,'_')}_${new Date().toISOString().slice(0,10)}.xlsx`);
}
