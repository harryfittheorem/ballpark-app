import ExtractedCalendar from "./_ExtractedCalendar";
import "./_group.css";

export function Current() {
  return <div className="clubhouse-crm crm-integrated" style={{ minHeight: "100vh", padding: "20px 30px" }}>
    <div style={{ fontSize: 11, color: "#66756b", marginBottom: 12 }}>
      CURRENT STAGING COMPONENT · Extracted reference · Fictional data · No live writes
    </div>
    <ExtractedCalendar locationId="sample-location" onOpenThread={() => undefined} />
  </div>;
}
