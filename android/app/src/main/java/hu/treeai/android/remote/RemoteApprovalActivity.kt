package hu.treeai.android.remote

import android.content.Intent
import android.media.projection.MediaProjectionManager
import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import android.app.AlertDialog

class RemoteApprovalActivity : ComponentActivity() {
    private val projection = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
        val service = RelayControlService.current
        if (r.resultCode == RESULT_OK && r.data != null) service?.approve(rid, true, r.resultCode, r.data)
        else service?.approve(rid, false)
        finish()
    }
    private var rid = ""
    override fun onCreate(state: Bundle?) { super.onCreate(state); window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON); rid = intent.getStringExtra("rid").orEmpty(); val host = intent.getStringExtra("host").orEmpty(); AlertDialog.Builder(this).setTitle("Távoli vezérlés").setMessage("A(z) $host laptop vezérelni szeretné a telefonod képernyőjét. Engedélyezed?\n\nA képernyőzárat PIN/minta esetén a rendszer nem oldja fel automatikusan.").setPositiveButton("Engedélyezés") { _, _ -> val m = getSystemService(MEDIA_PROJECTION_SERVICE) as MediaProjectionManager; projection.launch(m.createScreenCaptureIntent()) }.setNegativeButton("Elutasítás") { _, _ -> RelayControlService.current?.approve(rid, false); finish() }.setOnCancelListener { RelayControlService.current?.approve(rid, false); finish() }.show() }
}
