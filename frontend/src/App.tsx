import { useEffect, useMemo, useState } from "react";
import { api, setToken, type AuthUser } from "./lib/api";

type Clinic = { id: string; name: string };
type Appointment = {
  id: string;
  startsAt: string;
  endsAt: string;
  status: string;
  notes?: string;
  dailyRoomUrl?: string;
  doctor?: { fullName: string };
  patient?: { fullName: string };
  clinic?: { name: string };
};

type RecordRow = {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  s3Key?: string | null;
};

export function App() {
  const [email, setEmail] = useState("patient@demo.health");
  const [password, setPassword] = useState("Demo12345!");
  const [token, setAuthToken] = useState<string | null>(localStorage.getItem("token"));
  const [user, setUser] = useState<AuthUser | null>(null);
  const [clinics, setClinics] = useState<Clinic[]>([]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [records, setRecords] = useState<RecordRow[]>([]);
  const [doctorId, setDoctorId] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [notes, setNotes] = useState("");
  const [message, setMessage] = useState("");

  const [recordPatientId, setRecordPatientId] = useState("");
  const [recordTitle, setRecordTitle] = useState("Clinical Note");
  const [recordPayloadText, setRecordPayloadText] = useState("{\n  \"text\": \"Hello\"\n}");
  const [recordFile, setRecordFile] = useState<File | null>(null);

  useEffect(() => {
    setToken(token);
    if (!token) {
      setUser(null);
      return;
    }
    api.get("/auth/me").then((r) => setUser(r.data)).catch(() => logout());
  }, [token]);

  useEffect(() => {
    if (user?.role === "PATIENT") {
      setRecordPatientId(user.id);
    }
  }, [user]);

  const activeClinicId = useMemo(() => user?.clinicId ?? clinics[0]?.id ?? "", [user, clinics]);

  async function loadData() {
    const [c, a] = await Promise.all([api.get("/clinics"), api.get("/appointments/mine")]);
    setClinics(c.data);
    setAppointments(a.data);

    const clinicId = user?.clinicId ?? c.data[0]?.id ?? "";
    const patientId = user?.role === "PATIENT" ? user?.id : recordPatientId;
    if (!clinicId || !patientId) return;

    try {
      const r = await api.get(`/records/${clinicId}/patient/${patientId}`);
      setRecords(r.data);
    } catch {
      setRecords([]);
    }
  }

  async function login(e: React.FormEvent) {
    e.preventDefault();
    setMessage("");
    try {
      const res = await api.post("/auth/login", { email, password });
      setAuthToken(res.data.token);
      localStorage.setItem("token", res.data.token);
      await loadData();
      setMessage("Logged in");
    } catch (err: any) {
      setMessage(err?.response?.data?.error ?? "Login failed");
    }
  }

  async function book(e: React.FormEvent) {
    e.preventDefault();
    setMessage("");
    try {
      await api.post("/appointments", {
        clinicId: activeClinicId,
        doctorId,
        startsAt: new Date(startsAt).toISOString(),
        endsAt: new Date(endsAt).toISOString(),
        notes,
      });
      await loadData();
      setMessage("Appointment booked");
    } catch (err: any) {
      setMessage(err?.response?.data?.error ?? "Booking failed");
    }
  }

  async function createVideoRoom(id: string) {
    await api.patch(`/appointments/${id}`, { createVideoRoom: true, status: "CONFIRMED" });
    await loadData();
  }

  function logout() {
    setAuthToken(null);
    setToken(null);
    localStorage.removeItem("token");
    setAppointments([]);
    setClinics([]);
    setRecords([]);
    setUser(null);
  }

  async function createJsonRecord(e: React.FormEvent) {
    e.preventDefault();
    setMessage("");
    try {
      if (!activeClinicId || !recordPatientId) throw new Error("Missing clinicId or patientId");
      const payload = JSON.parse(recordPayloadText);
      await api.post(`/records/${activeClinicId}/patient/${recordPatientId}`, {
        title: recordTitle,
        payload,
      });
      await loadData();
      setRecordPayloadText("{\n  \"text\": \"Hello\"\n}");
      setMessage("Record created");
    } catch (err: any) {
      setMessage(err?.response?.data?.error ?? err?.message ?? "Create record failed");
    }
  }

  async function uploadFileRecord(e: React.FormEvent) {
    e.preventDefault();
    setMessage("");
    if (!recordFile) {
      setMessage("Pick a file first");
      return;
    }
    try {
      if (!activeClinicId || !recordPatientId) throw new Error("Missing clinicId or patientId");
      const form = new FormData();
      form.append("title", recordTitle);
      form.append("file", recordFile);
      if (recordPayloadText.trim()) {
        form.append("payload", recordPayloadText);
      }
      await api.post(`/records/${activeClinicId}/patient/${recordPatientId}/upload`, form, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      await loadData();
      setRecordFile(null);
      setMessage("File uploaded");
    } catch (err: any) {
      setMessage(err?.response?.data?.error ?? err?.message ?? "Upload failed");
    }
  }

  async function refreshRecords() {
    const clinicId = activeClinicId;
    const patientId = user?.role === "PATIENT" ? user?.id : recordPatientId;
    if (!clinicId || !patientId) return;
    const r = await api.get(`/records/${clinicId}/patient/${patientId}`);
    setRecords(r.data);
  }

  return (
    <div className="container">
      <h1>Telemedicine Booking & Records</h1>
      {!token ? (
        <form onSubmit={login} className="card">
          <h2>Login</h2>
          <label>Email</label><input value={email} onChange={(e) => setEmail(e.target.value)} />
          <label>Password</label><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
          <button type="submit">Sign in</button>
          <p className="hint">Demo users: admin@demo.health / doctor@demo.health / patient@demo.health (password: Demo12345!)</p>
        </form>
      ) : (
        <>
          <div className="card">
            <div className="row"><strong>{user?.fullName}</strong><span>{user?.role}</span><button onClick={logout}>Logout</button></div>
          </div>
          {user?.role === "PATIENT" && (
            <form onSubmit={book} className="card">
              <h2>Book Appointment</h2>
              <label>Doctor ID</label><input value={doctorId} onChange={(e) => setDoctorId(e.target.value)} />
              <label>Start</label><input type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} />
              <label>End</label><input type="datetime-local" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} />
              <label>Notes</label><textarea value={notes} onChange={(e) => setNotes(e.target.value)} />
              <button type="submit">Book</button>
              <p className="hint">Tip: Use doctor ID from seeded DB or API response.</p>
            </form>
          )}
          <div className="card">
            <h2>Appointments</h2>
            <ul>
              {appointments.map((a) => (
                <li key={a.id} className="appt">
                  <div>
                    <strong>{new Date(a.startsAt).toLocaleString()}</strong> — {a.status}
                    <div>{a.clinic?.name} | Dr: {a.doctor?.fullName} | Patient: {a.patient?.fullName}</div>
                    {a.dailyRoomUrl && <a href={a.dailyRoomUrl} target="_blank">Join Teleconsultation</a>}
                  </div>
                  {(user?.role === "DOCTOR" || user?.role === "CLINIC_MANAGER" || user?.role === "ADMIN") && (
                    <button onClick={() => createVideoRoom(a.id)}>Create Video Room</button>
                  )}
                </li>
              ))}
            </ul>
          </div>

          <div className="card">
            <h2>Patient Records</h2>
            <p className="hint">Encrypted metadata is stored in DB; file bytes (if uploaded) go to S3 when configured.</p>

            {user?.role !== "PATIENT" && (
              <form className="card" onSubmit={(e) => e.preventDefault()} style={{ padding: 0 }}>
                <label>Patient ID</label>
                <input value={recordPatientId} onChange={(e) => setRecordPatientId(e.target.value)} />
              </form>
            )}

            <div style={{ display: "flex", gap: "1rem", flexWrap: "wrap" }}>
              {user?.role !== "PATIENT" && (
                <form onSubmit={createJsonRecord} className="card" style={{ flex: "1 1 320px" }}>
                  <h3 style={{ margin: 0 }}>Create Encrypted JSON Record</h3>
                  <label>Title</label>
                  <input value={recordTitle} onChange={(e) => setRecordTitle(e.target.value)} />
                  <label>Payload (JSON)</label>
                  <textarea value={recordPayloadText} onChange={(e) => setRecordPayloadText(e.target.value)} />
                  <button type="submit">Create</button>
                </form>
              )}

              {user?.role !== "PATIENT" && (
                <form onSubmit={uploadFileRecord} className="card" style={{ flex: "1 1 320px" }}>
                  <h3 style={{ margin: 0 }}>Upload Encrypted File Metadata</h3>
                  <label>Title</label>
                  <input value={recordTitle} onChange={(e) => setRecordTitle(e.target.value)} />
                  <label>Payload (optional JSON)</label>
                  <textarea value={recordPayloadText} onChange={(e) => setRecordPayloadText(e.target.value)} />
                  <label>File</label>
                  <input type="file" onChange={(e) => setRecordFile(e.target.files?.[0] ?? null)} />
                  <button type="submit">Upload</button>
                </form>
              )}
            </div>

            <div style={{ marginTop: "1rem" }}>
              <button onClick={refreshRecords}>Refresh</button>
            </div>

            <ul>
              {records.map((r) => (
                <li key={r.id} className="appt">
                  <div>
                    <strong>{r.title}</strong>
                    <div>{new Date(r.createdAt).toLocaleString()}</div>
                    {r.s3Key && <div className="hint">Storage: {String(r.s3Key).slice(0, 80)}</div>}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
      {!!message && <p className="message">{message}</p>}
    </div>
  );
}
