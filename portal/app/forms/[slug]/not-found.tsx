export default function FormNotFound() {
  return (
    <main style={{ minHeight: "60vh", display: "flex", alignItems: "center", justifyContent: "center", padding: 24, fontFamily: "system-ui, sans-serif" }}>
      <div style={{ maxWidth: 420, textAlign: "center" }}>
        <h1 style={{ fontSize: 22, margin: "0 0 8px" }}>This form isn&apos;t available right now</h1>
        <p style={{ margin: 0, color: "#555", lineHeight: 1.5 }}>
          It may be paused or the link may have changed. Please contact the facility directly and they will help you.
        </p>
      </div>
    </main>
  );
}
