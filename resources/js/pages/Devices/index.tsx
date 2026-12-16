import ConfirmModal from '@/Components/confirmModal';
import EditDeviceModal from '@/Components/EditModal';
import MainLayout from '@/Layouts/MainLayout';
import DescargaManual from './DescargaManual';
import HorasDescarga from './HorasDescarga';
import { Link, router, usePage } from '@inertiajs/react';
import { AlertTriangle, ArrowLeft, CheckCircle2, Pencil, Plus, Trash2, RefreshCcw, Upload } from 'lucide-react';
import axios from 'axios';
import React from 'react';

interface Device {
    id: number;
    name: string;
    ip: string;
    port: number;
    state: boolean;
    serial_number: string | null;
    firmware_version: string | null;
    platform: string | null;
    fingerprint_algorithm: string | null;
    algorithm_family: string | null;
    hardware_synced_at: string | null;
}

interface Compatibilidad {
    estado: 'compatible' | 'incompatible' | 'desconocido' | 'insuficiente';
    message: string;
}

export default function DevicesIndex() {
    const { devices, compatibilidad, flash } = usePage().props as unknown as {
        devices: Device[];
        compatibilidad: Compatibilidad;
        flash?: any;
    };

    // Estado local para no depender de una recarga tras consultar los equipos.
    const [compat, setCompat] = React.useState<Compatibilidad>(compatibilidad);
    const [comprobando, setComprobando] = React.useState(false);
    const [restaurandoId, setRestaurandoId] = React.useState<number | null>(null);
    const [aviso, setAviso] = React.useState<{ tipo: 'ok' | 'error'; texto: string } | null>(null);

    React.useEffect(() => setCompat(compatibilidad), [compatibilidad]);

    // Lee por red el algoritmo de huella de cada equipo y lo guarda, para
    // saber si las huellas podrán copiarse entre ellos.
    const comprobarHardware = async () => {
        setComprobando(true);
        setAviso(null);

        try {
            const res = await axios.post(route('devices.comprobarHardware'));
            setCompat(res.data.compatibilidad);
            setAviso({ tipo: 'ok', texto: res.data.message });
            router.reload({ only: ['devices', 'compatibilidad'] });
        } catch (e: any) {
            const data = e?.response?.data;
            if (data?.compatibilidad) setCompat(data.compatibilidad);
            setAviso({ tipo: 'error', texto: data?.message ?? 'No se pudo consultar a los dispositivos.' });
        } finally {
            setComprobando(false);
        }
    };

    // Repuebla un huellero nuevo o reemplazado con las huellas respaldadas en
    // base de datos, para que nadie tenga que volver a enrolar el dedo.
    const restaurarHuellas = async (device: Device) => {
        if (!window.confirm(`Se restaurarán en "${device.name}" las huellas respaldadas de todos los empleados. ¿Continuar?`)) {
            return;
        }

        setRestaurandoId(device.id);
        setAviso(null);

        try {
            const res = await axios.post(route('devices.restaurarHuellas', device.id));
            setAviso({ tipo: 'ok', texto: res.data.message });
        } catch (e: any) {
            setAviso({
                tipo: 'error',
                texto: e?.response?.data?.message ?? 'No se pudieron restaurar las huellas.',
            });
        } finally {
            setRestaurandoId(null);
        }
    };

    const [showModal, setShowModal] = React.useState(false);
    const [deleteId, setDeleteId] = React.useState<number | null>(null);

    const [showEditModal, setShowEditModal] = React.useState(false);
    const [selectedDevice, setSelectedDevice] = React.useState<Device | null>(null);

    const handleDelete = (id: number) => {
        setDeleteId(id);
        setShowModal(true);
    };  

    const handleEditClick = (device: Device) => {
        setSelectedDevice(device);
        setShowEditModal(true);
    };
    

    const confirmDelete = React.useCallback(() => {
        if (deleteId !== null) {
            router.delete(route('devices.destroy', deleteId));
            setShowModal(false);
            setDeleteId(null);
        }
    }, [deleteId]);

    return (
        <div className="p-6">
            <h1 className="mb-8 flex items-center justify-center text-2xl font-bold">Dispositivos ZKTeco</h1>
            <div className="m-3 mb-8 flex items-center justify-between">
                <Link
                    href={route('servicios')}
                    className="flex items-center gap-2 rounded-lg border border-[#a81c24] px-4 py-2 font-bold text-[#a81c24] transition hover:bg-[#a81c24] hover:font-bold hover:text-white"
                >
                    <ArrowLeft size={18} />
                    Volver a Servicios
                </Link>
                <Link
                    href={route('devices.create')}
                    className="flex items-center rounded-lg border border-[#95c020] px-4 py-2 font-bold text-[#95c020] hover:bg-[#95c020] hover:font-bold hover:text-white"
                >
                    <Plus className="mr-2" size={18} /> Agregar
                </Link>
            </div>

            {flash?.success && <div className="mb-4 rounded bg-green-100 p-3 text-green-700">{flash.success}</div>}

            {aviso && (
                <div
                    className={`mb-4 rounded p-3 ${
                        aviso.tipo === 'ok' ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'
                    }`}
                >
                    {aviso.texto}
                </div>
            )}

            {/* Aviso de compatibilidad: las huellas sólo se copian entre
                equipos que comparten la familia del algoritmo (VX 9 vs 10). */}
            <div className="m-2 mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-200 bg-gray-50 p-3">
                <div className="flex items-start gap-2">
                    {compat.estado === 'compatible' ? (
                        <CheckCircle2 className="mt-0.5 shrink-0 text-green-600" size={18} />
                    ) : (
                        <AlertTriangle
                            className={`mt-0.5 shrink-0 ${
                                compat.estado === 'incompatible' ? 'text-red-600' : 'text-yellow-600'
                            }`}
                            size={18}
                        />
                    )}
                    <span
                        className={`text-sm ${
                            compat.estado === 'compatible'
                                ? 'text-green-700'
                                : compat.estado === 'incompatible'
                                  ? 'font-semibold text-red-700'
                                  : 'text-yellow-700'
                        }`}
                    >
                        {compat.message}
                    </span>
                </div>

                <button
                    onClick={comprobarHardware}
                    disabled={comprobando}
                    className="flex shrink-0 items-center gap-2 rounded-lg border border-[#95c020] px-4 py-2 text-sm font-bold text-[#95c020] transition hover:bg-[#95c020] hover:text-white disabled:opacity-50"
                >
                    <RefreshCcw size={16} className={comprobando ? 'animate-spin' : ''} />
                    {comprobando ? 'Consultando…' : 'Comprobar hardware'}
                </button>
            </div>

            <div className="m-2 rounded-lg border border-[#95c020] bg-white">
                <div className="max-h-96 w-full overflow-y-auto">
                    <table className="w-full border-collapse text-left text-sm rtl:text-right">
                        <thead>
                            <tr className="bg-[#95c020] text-white">
                                <th className="px-2 py-4 text-center">ID</th>
                                <th className="px-2 py-4 text-center">Nombre</th>
                                <th className="px-2 py-4 text-center">IP</th>
                                <th className="px-2 py-4 text-center">Puerto</th>
                                <th className="px-2 py-4 text-center">Algoritmo</th>
                                <th className="px-2 py-4 text-center">Estado</th>
                                <th className="px-2 py-4 text-center">Acciones</th>
                            </tr>
                        </thead>
                        <tbody>
                            {devices.map((device) => (
                                <tr key={device.id} className="text-center">
                                    <td className="px-5 py-5 text-center font-bold">{device.id}</td>
                                    <td className="px-5 py-5 text-center">{device.name}</td>
                                    <td className="px-5 py-5 text-center font-black">{device.ip}</td>
                                    <td className="px-5 py-5 text-center">{device.port}</td>
                                    <td className="px-5 py-5 text-center">
                                        {device.algorithm_family ? (
                                            <span
                                                className="rounded-full bg-blue-100 px-2 py-1 text-xs font-semibold text-blue-700"
                                                title={`Reportado por el equipo: ${device.fingerprint_algorithm}`}
                                            >
                                                v{device.algorithm_family}
                                            </span>
                                        ) : (
                                            <span className="text-xs text-gray-400">sin leer</span>
                                        )}
                                    </td>
                                    <td className="px-5 py-5 text-center">
                                        <span
                                            className={`rounded-full px-2 py-1 text-xs font-semibold ${
                                                device.state ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'
                                            }`}
                                        >
                                            {device.state ? 'Activo' : 'Inactivo'}
                                        </span>
                                    </td>

                                    <td className="flex items-center justify-center space-x-4 px-4 py-2">
                                        <button
                                            onClick={() => handleEditClick(device)}
                                            className="rounded border border-yellow-500 text-yellow-500 px-3 py-2 hover:bg-yellow-500 hover:text-white"
                                        >
                                            <Pencil size={16} />
                                        </button>
                                        <button
                                            onClick={() => restaurarHuellas(device)}
                                            disabled={restaurandoId === device.id}
                                            title="Restaurar en este equipo las huellas respaldadas en base de datos"
                                            className="rounded border border-blue-600 px-3 py-2 text-blue-600 hover:bg-blue-600 hover:text-white disabled:opacity-50"
                                        >
                                            <Upload size={16} className={restaurandoId === device.id ? 'animate-pulse' : ''} />
                                        </button>
                                        <button
                                            onClick={() => handleDelete(device.id)}
                                            className="inline-flex items-center rounded border border-red-600 text-red-600 px-3 py-2 hover:bg-red-600 hover:text-white"
                                        >
                                            <Trash2 size={16}
                                             />
                                        </button>
                                    </td>
                                    
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>

                {/* Descarga inmediata, aparte del calendario */}
                <div className="mt-6">
                    <DescargaManual devices={devices} />
                </div>

                {/* Horas a las que se descargan las marcaciones solas */}
                <div className="mt-4">
                    <HorasDescarga devices={devices} />
                </div>

                {/*Modal que se encarga de dar una vista antes de eliminar*/}

                <ConfirmModal
                    show={showModal}
                    title="Eliminar dispositivo"
                    message="¿Seguro que deseas eliminar este dispositivo? Esta acción no se puede deshacer."
                    onConfirm={confirmDelete}
                    onClose={() => setShowModal(false)}
                />

                {/*Modal que muestra edicion de los demas*/}

                <EditDeviceModal show={showEditModal} device={selectedDevice} onClose={() => setShowEditModal(false)} />
            </div>
        </div>
    );
}

DevicesIndex.layout = (page: React.ReactNode) => <MainLayout RouteNavbar={(page as any).props.currentRouteName}>{page}</MainLayout>;
