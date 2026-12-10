import mongoose from 'mongoose';

const serverMonitorStateSchema = new mongoose.Schema(
  {
    serverName: {
      type: String,
      required: true,
      unique: true,
    },
    lastStatus: { type: String, default: null },
    lastCheckTime: { type: Date, default: null },
    lastAlertTime: { type: Date, default: null },
    recoveryPending: { type: Boolean, default: false },
    alertClaimId: { type: String, default: null },
    alertClaimUntil: { type: Date, default: null },
    // Downtime notice: null while none is owed, "scheduled" for a downtime
    // first seen inside the weekly schedule, "scheduledSent" once its
    // scheduled close notice went out, "sent" once an outage outside the
    // schedule was announced; cleared when the server is back.
    outageNotice: { type: String, default: null },
    outageClaimId: { type: String, default: null },
    outageClaimUntil: { type: Date, default: null },
  },
  { timestamps: true },
);

export default mongoose.model(
  'ServerMonitorState',
  serverMonitorStateSchema,
  'server_monitor_states',
);
