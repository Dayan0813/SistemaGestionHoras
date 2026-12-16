import logoWhite from '@/Assets/LogoWhite.png';
import { Link, usePage } from '@inertiajs/react';
import { ChevronDown, ChevronLeft, ChevronRight, LogOut } from 'lucide-react';
import React, { useState } from 'react';

interface MainLayoutProps {
    children: React.ReactNode;
    RouteNavbar: string;
}

function NavItem({ label, active, href }: { label: string; active: boolean; href: string }) {
    return (
        <Link href={href}>
            <div className={`group flex items-center justify-center gap-2 rounded-md px-3 py-1.5 text-[13px] transition-all cursor-pointer text-center
                ${active
                    ? 'bg-white/15 font-semibold text-white'
                    : 'text-white/70 hover:bg-white/10 hover:text-white'
                }`}>
                {active && <span className="h-1.5 w-1.5 flex-shrink-0 rounded-full bg-white" />}
                {label}
            </div>
        </Link>
    );
}

function NavGroup({ label, open, onToggle, children }: {
    label: string;
    open: boolean;
    onToggle: () => void;
    children: React.ReactNode;
}) {
    return (
        <div>
            <button
                onClick={onToggle}
                className="flex w-full items-center justify-center gap-2 rounded-md px-3 py-1.5 text-[13px] font-semibold text-white/90 transition-all hover:bg-white/10"
            >
                {label}
                <ChevronDown
                    size={13}
                    className={`text-white/60 transition-transform duration-300 ${open ? 'rotate-180' : 'rotate-0'}`}
                />
            </button>
            <div
                className="overflow-hidden transition-all duration-300 ease-in-out"
                style={{ maxHeight: open ? '500px' : '0px', opacity: open ? 1 : 0 }}
            >
                <div className="mt-0.5 flex flex-col gap-0.5 pb-0.5">
                    {children}
                </div>
            </div>
        </div>
    );
}

export default function MainLayout({ children, RouteNavbar }: MainLayoutProps) {
    const { auth } = usePage().props as any;
    const roles: string[] = auth?.user?.roles ?? [];
    const permissions: string[] = auth?.user?.permissions ?? [];

    const isAdmin       = roles.includes('admin');
    const isAdminNomina = roles.includes('admin_nomina');
    const isAuxTh       = roles.includes('aux_th');
    const canProgram = permissions.includes('programaciones.crear');
    const canViewProgram = permissions.includes('programaciones.ver');
    const canEmployees = permissions.includes('empleados.ver');
    const canAbsences = permissions.includes('ausencias.ver');
    const canMarkings = permissions.includes('marcaciones.ver');
    const canConsolidados = permissions.includes('consolidados.ver');
    const canManageDevices = permissions.includes('dispositivos.gestionar');

    const [serviciosOpen, setServiciosOpen] = useState(false);
    const [adminOpen, setAdminOpen] = useState(false);
    const [sidebarOpen, setSidebarOpen] = useState(true);
    const [gestionOpen, setGestionOpen] = useState(false);
    const [programacionOpen, setProgramacionOpen] = useState(false);
    const [asistenciaOpen, setAsistenciaOpen] = useState(false);
    const [nominaOpen, setNominaOpen] = useState(false);

    return (
        <div className="flex h-screen overflow-hidden">

            {/* SIDEBAR */}
            <aside
                className={`hidden sm:flex h-screen flex-shrink-0 flex-col bg-[#8a1720] min-h-0 relative transition-all duration-300 ease-in-out ${sidebarOpen ? 'w-60' : 'w-0 overflow-hidden'}`}
            >

                {/* Logo */}
                <div className="flex flex-col items-center px-5 pb-4 pt-6">
                    <img src={logoWhite} className="w-[80%] opacity-95" />
                    <p className="mt-1 text-[10px] font-semibold uppercase tracking-widest text-white/50 text-center">
                        Gestor de Tiempos
                    </p>
                </div>

                {/* Divisor */}
                <div className="mx-4 mb-3 h-px bg-white/10" />

                {/* Nav */}
                <nav className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 py-1 mt-4">

                    {(isAdmin || isAdminNomina) && (
                        <NavItem label="Inicio" active={RouteNavbar === 'inicio'} href={route('inicio')} />
                    )}

                    {(isAdmin || canManageDevices) && (
                        <NavGroup label="Servicios" open={serviciosOpen} onToggle={() => setServiciosOpen(o => !o)}>
                            {canManageDevices && (
                                <NavItem label="Dispositivos"    active={RouteNavbar === 'devices'}               href={route('devices.index')} />
                            )}
                            {isAdmin && (
                                <>
                                    <NavItem label="Consolidados"        active={RouteNavbar === 'consolidations'}         href={route('consolidations.index')} />
                                    <NavItem label="Control"             active={RouteNavbar === 'consolidations.control'} href={route('consolidations.control')} />
                                    <NavItem label="Temporales"          active={RouteNavbar === 'temporales.consolidado'} href={route('temporales.consolidado')} />
                                    <NavItem label="Crear Usuario"       active={RouteNavbar === 'users.create'}           href={route('users.create')} />
                                    <NavItem label="Plan Vacacional"     active={RouteNavbar === 'plan-vacaciones'}        href={route('plan-vacaciones')} />
                                    <NavItem label="Cal. Operativo"      active={RouteNavbar === 'operatingCalendar'}      href={route('operatingCalendar.index')} />
                                    <NavItem label="Novedades"           active={RouteNavbar === 'ausencias'}              href={route('ausencias')} />
                                </>
                            )}
                        </NavGroup>
                    )}

                    {isAdmin && canViewProgram && (
                        <NavItem
                            label={canProgram ? 'Programación' : 'Ver Programaciones'}
                            active={RouteNavbar === 'programaciones'}
                            href={route('programaciones')}
                        />
                    )}

                    {(canEmployees || canMarkings || canProgram) && (
                        isAdmin ? (
                            <NavGroup label="Administración" open={adminOpen} onToggle={() => setAdminOpen(o => !o)}>
                                {canMarkings && (
                                    <NavItem label="Marcaciones"           active={RouteNavbar === 'markingslogs'}           href={route('markinglogs')} />
                                )}
                                {canMarkings && (
                                    <NavItem label="Dashboard Asistencia"  active={RouteNavbar === 'asistencia-dashboard'}   href={route('asistencia-dashboard')} />
                                )}
                                {canEmployees && (
                                    <NavItem label="Empleados"             active={RouteNavbar === 'empleados'}              href={route('empleados')} />
                                )}
                                {canProgram && (
                                    <NavItem label="Áreas"                 active={RouteNavbar === 'areas'}                  href={route('areas')} />
                                )}
                                {canMarkings && (
                                    <NavItem label="Buscar por Cédula"     active={RouteNavbar === 'marcaciones.cedula'}      href={route('marcaciones.cedula')} />
                                )}
                                {canMarkings && (
                                    <NavItem label="Cal. vs Marcaciones"   active={RouteNavbar === 'calendario-marcaciones'}  href={route('calendario.marcaciones')} />
                                )}
                                {canMarkings && (
                                    <NavItem label="Alertas"               active={RouteNavbar === 'alertas'}                href={route('alertas')} />
                                )}
                                {canAbsences && !isAdmin && (
                                    <NavItem label="Ausencias"             active={RouteNavbar === 'ausencias'}              href={route('ausencias')} />
                                )}
                            </NavGroup>
                        ) : (
                            <>
                                {/* Gestión */}
                                {(canEmployees || permissions.includes('areas.ver')) && (
                                    <NavGroup label="Gestión" open={gestionOpen} onToggle={() => setGestionOpen(o => !o)}>
                                        {canEmployees && (
                                            <NavItem label="Empleados" active={RouteNavbar === 'empleados'} href={route('empleados')} />
                                        )}
                                        {(canProgram || permissions.includes('areas.ver')) && (
                                            <NavItem label="Áreas" active={RouteNavbar === 'areas'} href={route('areas')} />
                                        )}
                                    </NavGroup>
                                )}

                                {/* Programación */}
                                {(canViewProgram || canAbsences) && (
                                    <NavGroup label="Programación" open={programacionOpen} onToggle={() => setProgramacionOpen(o => !o)}>
                                        {canViewProgram && (
                                            <NavItem label={canProgram ? 'Programaciones' : 'Ver Programaciones'} active={RouteNavbar === 'programaciones'} href={route('programaciones')} />
                                        )}
                                        {canAbsences && (
                                            <NavItem label="Ausencias" active={RouteNavbar === 'ausencias'} href={route('ausencias')} />
                                        )}
                                        {canAbsences && (
                                            <NavItem label="Plan Vacacional" active={RouteNavbar === 'plan-vacaciones'} href={route('plan-vacaciones')} />
                                        )}
                                        {roles.includes('coordinator') && !isAuxTh && (
                                            <NavItem label="Cal. Operativo" active={RouteNavbar === 'operatingCalendar'} href={route('operatingCalendar.index')} />
                                        )}
                                    </NavGroup>
                                )}

                                {/* Asistencia */}
                                {canMarkings && (
                                    <NavGroup label="Asistencia" open={asistenciaOpen} onToggle={() => setAsistenciaOpen(o => !o)}>
                                        <NavItem label="Marcaciones"          active={RouteNavbar === 'markingslogs'}          href={route('markinglogs')} />
                                        <NavItem label="Dashboard Asistencia" active={RouteNavbar === 'asistencia-dashboard'}  href={route('asistencia-dashboard')} />
                                        <NavItem label="Cal. vs Marcaciones"  active={RouteNavbar === 'calendario-marcaciones'} href={route('calendario.marcaciones')} />
                                        <NavItem label="Alertas"              active={RouteNavbar === 'alertas'}               href={route('alertas')} />
                                    </NavGroup>
                                )}

                                {/* Nómina */}
                                {canConsolidados && !roles.includes('coordinator') && (
                                    <NavGroup label="Nómina" open={nominaOpen} onToggle={() => setNominaOpen(o => !o)}>
                                        <NavItem label="Consolidados" active={RouteNavbar === 'consolidations'}         href={route('consolidations.index')} />
                                        <NavItem label="Control"      active={RouteNavbar === 'consolidations.control'} href={route('consolidations.control')} />
                                        <NavItem label="Temporales"   active={RouteNavbar === 'temporales.consolidado'} href={route('temporales.consolidado')} />
                                    </NavGroup>
                                )}

                                {isAuxTh && (
                                    <NavItem label="Cal. Operativo" active={RouteNavbar === 'operatingCalendar'} href={route('operatingCalendar.index')} />
                                )}

                                {canManageDevices && (
                                    <NavItem label="Dispositivos" active={RouteNavbar === 'devices'} href={route('devices.index')} />
                                )}
                            </>
                        )
                    )}

                </nav>

                {/* Divisor */}
                <div className="mx-4 h-px bg-white/10" />

                {/* Salir */}
                <div className="px-2 py-3">
                    <Link
                        href={route('logout')}
                        method="post"
                        as="button"
                        className="flex w-full items-center justify-center gap-2 rounded-md px-3 py-1.5 text-[13px] text-white/60 transition-all hover:bg-white/10 hover:text-white"
                    >
                        <LogOut size={14} />
                        Cerrar sesión
                    </Link>
                </div>

            </aside>

            {/* CONTENIDO */}
            <main className="relative flex-1 overflow-y-auto bg-white">
                {/* Toggle sidebar button */}
                <button
                    onClick={() => setSidebarOpen(o => !o)}
                    className="absolute left-2 top-3 z-10 flex h-7 w-7 items-center justify-center rounded-full bg-[#8a1720] text-white shadow-md hover:bg-[#a01e29] transition-colors"
                    title={sidebarOpen ? 'Ocultar menú' : 'Mostrar menú'}
                >
                    {sidebarOpen ? <ChevronLeft size={14} /> : <ChevronRight size={14} />}
                </button>
                {children}
            </main>

        </div>
    );
}
