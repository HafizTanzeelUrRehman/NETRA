import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Clock3, Download, FolderKanban, GitBranch, LoaderCircle, Pencil, RefreshCw, Save, Trash2 } from 'lucide-react';
import { api } from '../api';

export default function ProjectsView({ canvasData, activeProjectId, defaultName, onLoadCanvas, showToast }) {
  const [projects, setProjects] = useState([]);
  const [projectName, setProjectName] = useState('');
  const [busy, setBusy] = useState(false);
  const [loadingProjects, setLoadingProjects] = useState(true);
  const [snapshots, setSnapshots] = useState([]);
  const [snapshotProjectId, setSnapshotProjectId] = useState(null);
  const [gns3Status, setGns3Status] = useState(null);
  const [gns3Projects, setGns3Projects] = useState([]);
  const [selectedGns3ProjectId, setSelectedGns3ProjectId] = useState('');

  const activeProject = useMemo(() => projects.find((project) => project.id === activeProjectId) || null, [projects, activeProjectId]);
  const currentGns3ProjectId = selectedGns3ProjectId || activeProject?.gns3_project_id || '';
  const refreshProjects = useCallback(async () => {
    setLoadingProjects(true);
    try {
      setProjects(await api.getProjects());
    } catch (error) {
      showToast(error.message || 'Could not load saved projects.', 'error');
    } finally {
      setLoadingProjects(false);
    }
  }, [showToast]);

  useEffect(() => {
    let mounted = true;
    api.getProjects().then((items) => {
      if (mounted) setProjects(items);
    }).catch((error) => {
      if (mounted) showToast(error.message || 'Could not load saved projects.', 'error');
    }).finally(() => {
      if (mounted) setLoadingProjects(false);
    });
    api.getGns3Status().then((status) => {
      if (mounted) setGns3Status(status);
    }).catch((error) => {
      if (mounted) setGns3Status({ configured: false, connected: false, message: error.message });
    });
    return () => { mounted = false; };
  }, [showToast]);

  const checkGns3 = async () => {
    setBusy(true);
    try {
      const status = await api.getGns3Status();
      setGns3Status(status);
      if (status.connected) {
        const remoteProjects = await api.getGns3Projects();
        setGns3Projects(remoteProjects);
        if (activeProject?.gns3_project_id && remoteProjects.some((project) => project.project_id === activeProject.gns3_project_id)) {
          setSelectedGns3ProjectId(activeProject.gns3_project_id);
        }
      } else setGns3Projects([]);
    } catch (error) {
      showToast(error.message || 'Could not connect to GNS3.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const saveProject = async () => {
    setBusy(true);
    try {
      const deviceIds = (canvasData.nodes || [])
        .map((device) => Number(device.id))
        .filter((id) => Number.isSafeInteger(id) && id > 0 && id < 1_000_000_000);
      if (activeProjectId) {
        await api.createProjectSnapshot(activeProjectId, { label: 'Saved from current canvas', canvas: canvasData, device_ids: deviceIds });
        showToast('New project version saved.');
      } else {
        const created = await api.createProject({ name: projectName.trim() || defaultName || 'Network project', canvas: canvasData, device_ids: deviceIds });
        onLoadCanvas(canvasData, created.id);
        setProjectName('');
        showToast(`Project “${created.name}” saved.`);
      }
      await refreshProjects();
      if (activeProjectId) await loadSnapshots(activeProjectId);
    } catch (error) {
      showToast(error.message || 'Could not save project.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const loadSnapshots = async (projectId) => {
    setSnapshotProjectId(projectId);
    try {
      setSnapshots(await api.getProjectSnapshots(projectId));
    } catch (error) {
      showToast(error.message || 'Could not load project versions.', 'error');
    }
  };

  const openProject = async (projectId) => {
    if (projectId !== activeProjectId && (canvasData.nodes || []).length && !window.confirm('Opening this project replaces the current canvas. Save the current canvas as a project version first if you need to keep it. Continue?')) return;
    setBusy(true);
    try {
      const project = await api.getProject(projectId);
      const deviceIds = (project.canvas?.nodes || [])
        .map((device) => Number(device.id))
        .filter((id) => Number.isSafeInteger(id) && id > 0 && id < 1_000_000_000);
      const binding = await api.bindProjectDevices(projectId, deviceIds);
      setSelectedGns3ProjectId(project.gns3_project_id || '');
      onLoadCanvas(project.canvas, project.id);
      if (binding.conflicts.length) showToast('Project opened; ' + binding.conflicts.join(', ') + ' remain assigned to another project.', 'warning');
      else showToast(`Opened project “${project.name}”.`);
    } catch (error) {
      showToast(error.message || 'Could not open project.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const renameProject = async (project) => {
    const name = window.prompt('Project name', project.name)?.trim();
    if (!name || name === project.name) return;
    try {
      await api.renameProject(project.id, { name, description: project.description || null });
      await refreshProjects();
      showToast('Project renamed.');
    } catch (error) {
      showToast(error.message || 'Could not rename project.', 'error');
    }
  };

  const restoreVersion = async (projectId, versionId) => {
    setBusy(true);
    try {
      const snapshot = await api.getProjectSnapshot(projectId, versionId);
      onLoadCanvas(snapshot.canvas, projectId);
      showToast(`Restored project version ${snapshot.version}.`);
    } catch (error) {
      showToast(error.message || 'Could not restore version.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const importGns3 = async () => {
    const remote = gns3Projects.find((project) => project.project_id === currentGns3ProjectId);
    if (!remote) return;
    if ((canvasData.nodes || []).length && !window.confirm('Replace the current canvas with the selected GNS3 topology? Save a project version first if you need to keep the current canvas.')) return;
    setBusy(true);
    try {
      const topology = await api.getGns3Topology(remote.project_id);
      onLoadCanvas(topology, activeProjectId || null);
      showToast(`Imported ${topology.total_nodes} devices and ${topology.total_edges} links from GNS3.`);
    } catch (error) {
      showToast(error.message || 'Could not import GNS3 topology.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const linkRemote = async () => {
    if (!activeProjectId) return showToast('Save this canvas as a NETRA project first.', 'warning');
    try {
      await api.setProjectGns3Link(activeProjectId, currentGns3ProjectId || null);
      await refreshProjects();
      showToast(currentGns3ProjectId ? 'GNS3 project linked to the active NETRA project.' : 'GNS3 project link removed.');
    } catch (error) {
      showToast(error.message || 'Could not link GNS3 project.', 'error');
    }
  };

  const unlinkRemote = async () => {
    if (!activeProjectId || !activeProject?.gns3_project_id) return;
    try {
      await api.setProjectGns3Link(activeProjectId, null);
      setSelectedGns3ProjectId('');
      await refreshProjects();
      showToast('GNS3 project link removed.');
    } catch (error) {
      showToast(error.message || 'Could not remove the GNS3 project link.', 'error');
    }
  };

  const removeProject = async (project) => {
    if (!window.confirm(`Delete NETRA project “${project.name}” and its saved versions?`)) return;
    try {
      await api.deleteProject(project.id);
      if (activeProjectId === project.id) {
        setSelectedGns3ProjectId('');
        onLoadCanvas({ nodes: [], edges: [], total_nodes: 0, total_edges: 0 }, null);
      }
      await refreshProjects();
      if (snapshotProjectId === project.id) { setSnapshots([]); setSnapshotProjectId(null); }
      showToast('Project and its versions deleted.');
    } catch (error) {
      showToast(error.message || 'Could not delete project.', 'error');
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div className="page-header">
        <div>
          <h1 className="page-title">Projects & Versions</h1>
          <p className="page-subtitle">Save named canvases, restore earlier versions, and import a GNS3 lab topology.</p>
        </div>
        <button className="btn btn-secondary btn-sm" onClick={refreshProjects} disabled={loadingProjects}>
          <RefreshCw size={14} /> Refresh
        </button>
      </div>

      <section className="topology-card" style={{ padding: 18 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
          <Save size={18} color="var(--accent-primary)" />
          <div>
            <div style={{ fontWeight: 700 }}>Save current canvas</div>
            <div className="page-subtitle">Current canvas: {(canvasData.nodes || []).length} devices · {(canvasData.edges || []).length} links</div>
          </div>
        </div>
        {!activeProjectId && (
          <input className="form-input" value={projectName} onChange={(event) => setProjectName(event.target.value)} placeholder={defaultName || 'Project name'} maxLength={120} style={{ marginBottom: 10 }} />
        )}
        <button className="btn btn-primary btn-sm" onClick={saveProject} disabled={busy}>
          <Save size={14} /> {activeProjectId ? `Save new version${activeProject ? ` of ${activeProject.name}` : ''}` : 'Save as new project'}
        </button>
        {activeProject && <span className="form-hint" style={{ marginLeft: 10 }}>Active project · version {activeProject.latest_version || 1}</span>}
      </section>

      <div className="projects-two-column" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.15fr) minmax(320px, 0.85fr)', gap: 16, alignItems: 'start' }}>
        <section className="topology-card" style={{ padding: 18 }}>
          <h2 style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 16, margin: '0 0 14px' }}><FolderKanban size={17} /> Saved projects</h2>
          {loadingProjects ? <LoaderCircle className="spinner-sm" /> : projects.length === 0 ? (
            <div className="state-desc">No saved projects yet. Save the current canvas to create the first one.</div>
          ) : projects.map((project) => (
            <div key={project.id} style={{ padding: '12px 0', borderTop: '1px solid var(--border-subtle)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'center' }}>
                <div>
                  <strong>{project.name}</strong>
                  <div className="form-hint">{project.snapshot_count} versions · updated {new Date(project.updated_at).toLocaleString()}</div>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button className="btn btn-secondary btn-sm" onClick={() => openProject(project.id)} disabled={busy}>Open</button>
                  <button className="btn btn-secondary btn-sm" onClick={() => loadSnapshots(project.id)} title="Version history"><Clock3 size={14} /></button>
                  <button className="btn btn-secondary btn-sm" onClick={() => renameProject(project)} title="Rename project"><Pencil size={14} /></button>
                  <button className="btn btn-danger btn-sm" onClick={() => removeProject(project)} title="Delete project"><Trash2 size={14} /></button>
                </div>
              </div>
              {snapshotProjectId === project.id && (
                <div style={{ margin: '10px 0 0 10px', paddingLeft: 12, borderLeft: '2px solid var(--border-subtle)' }}>
                  {snapshots.map((snapshot) => (
                    <div key={snapshot.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '5px 0' }}>
                      <span className="form-hint">v{snapshot.version} · {snapshot.label || 'Saved version'} · {new Date(snapshot.created_at).toLocaleString()}</span>
                      <button className="btn btn-secondary btn-sm" onClick={() => restoreVersion(project.id, snapshot.id)} disabled={busy}>Restore</button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </section>

        <section className="topology-card" style={{ padding: 18 }}>
          <h2 style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 16, margin: '0 0 8px' }}><GitBranch size={17} /> GNS3 lab import</h2>
          <p className="page-subtitle">Read-only connection. Importing copies devices and links into NETRA; it does not start, stop, or change the GNS3 lab.</p>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '14px 0' }}>
            <span className={`status-dot ${gns3Status?.connected ? 'online' : 'unknown'}`} />
            <span style={{ fontSize: 13 }}>{gns3Status?.message || 'Checking GNS3 controller…'}</span>
          </div>
          {gns3Status?.base_url && <div className="form-hint">Controller: {gns3Status.base_url}{gns3Status.version ? ` · version ${gns3Status.version}` : ''}</div>}
          <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
            <button className="btn btn-secondary btn-sm" onClick={checkGns3} disabled={busy}><RefreshCw size={14} /> Check connection</button>
          </div>
          {gns3Status?.connected && (
            <>
              <select className="form-select" value={currentGns3ProjectId} onChange={(event) => setSelectedGns3ProjectId(event.target.value)} style={{ marginTop: 12 }}>
                <option value="">Select a GNS3 project…</option>
                {gns3Projects.map((project) => <option key={project.project_id} value={project.project_id}>{project.name}</option>)}
              </select>
              <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                <button className="btn btn-primary btn-sm" onClick={importGns3} disabled={busy || !currentGns3ProjectId}><Download size={14} /> Import topology</button>
                <button className="btn btn-secondary btn-sm" onClick={linkRemote} disabled={!activeProjectId || !currentGns3ProjectId}>Link to NETRA project</button>
                {activeProject?.gns3_project_id && <button className="btn btn-secondary btn-sm" onClick={unlinkRemote} disabled={busy}>Unlink</button>}
              </div>
            </>
          )}
          {!gns3Status?.configured && <div className="form-hint" style={{ marginTop: 10 }}>Configure NETRA_GNS3_URL and optional NETRA_GNS3_USERNAME / NETRA_GNS3_PASSWORD in the backend .env file, then restart NETRA.</div>}
        </section>
      </div>
    </div>
  );
}
