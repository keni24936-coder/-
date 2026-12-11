package com.fieldsurvey.s5.transport

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.Message
import android.os.Messenger
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeout
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap

/**
 * IPC client for Fukui Computer FTConnect (`jp.co.fukuicompu.FTConnect.Service`),
 * allowing Trimble S5 / S9 / FOCUS 35 / FOCUS 50 control via the installed FTConnect
 * Android Messenger service without needing proprietary 0xA1 SLIP keys directly.
 */
class FtConnectTransport(
    private val context: Context,
    private val scope: CoroutineScope
) {
    companion object {
        const val FTCONNECT_PACKAGE = "jp.co.fukuicompu.ftconnect"
        const val FTCONNECT_SERVICE = "jp.co.fukuicompu.FTConnect.Service"

        // Handshake & Session
        const val MSG_CHECK_PERMISSION = 10015
        const val MSG_CHECK_PERMISSION_RESPONSE = 10016
        const val MSG_CONNECT_TS_BLUETOOTH = 10050
        const val MSG_CONNECT_TS_BLUETOOTH_RADIO = 10051
        const val MSG_CONNECT_TS_BLUETOOTH_RESPONSE = 10055
        const val MSG_CONNECT_TS_WIFI = 10060
        const val MSG_CONNECT_TS_WIFI_RESPONSE = 10065
        const val MSG_REQUEST_RECONNECT_WIFI = 10066
        const val MSG_DISCONNECT_TRIMBLE_TS = 10100
        const val MSG_DISCONNECT_TRIMBLE_TS_RESPONSE = 10101
        const val MSG_LINKDOWN_TRIMBLE_TS = 10102
        const val MSG_ERROR_RESPONSE_MODE = 20000

        // Parameters & Target / Lights
        const val MSG_GET_SETTING_PARAM = 10200
        const val MSG_GET_SETTING_PARAM_RESPONSE = 10201
        const val MSG_SET_SETTING_PARAM = 10210
        const val MSG_SET_SETTING_PARAM_RESPONSE = 10211
        const val MSG_SET_LOCK_MODE = 10244
        const val MSG_SET_LOCK_MODE_RESPONSE = 10245
        const val MSG_CHANGE_PRISM_TARGET = 10250
        const val MSG_CHANGE_PRISM_TARGET_RESPONSE = 10251
        const val MSG_GET_PRISM_TARGET = 10252
        const val MSG_GET_PRISM_TARGET_RESPONSE = 10253
        const val MSG_PRISM_WORKINGMODE_FIX = 10255
        const val MSG_PRISM_WORKINGMODE_FIX_RESPONSE = 10256
        const val MSG_SET_GUIDELIGHT = 10260
        const val MSG_SET_GUIDELIGHT_RESPONSE = 10261
        const val MSG_SET_STATUS_LIGHT = 10280
        const val MSG_SET_STATUS_LIGHT_RESPONSE = 10281
        const val MSG_SET_ZERO_HORIZON_ANGLE = 10290
        const val MSG_SET_SEARCH_RANGE = 10291

        // Search & Observation
        const val MSG_SEARCH_START = 10300
        const val MSG_SEARCH_START_RESPONSE = 10301
        const val MSG_SEARCH_STATE = 10305
        const val MSG_SEARCH_STOP = 10350
        const val MSG_SEARCH_STOP_RESPONSE = 10351
        const val MSG_OBSERVE_VHSD = 10500
        const val MSG_OBSERVE_VH = 10501
        const val MSG_OBSERVE_RESPONSE = 10510
        const val MSG_OBSERVE_STOP = 10520
        const val MSG_OBSERVE_STOP_RESPONSE = 10521

        // Tracking & Monitoring
        const val MSG_TRACKING_START = 10550
        const val MSG_TRACKING_START_RESPONSE = 10551
        const val MSG_TRACKING_STATE_CHANGED = 10556
        const val MSG_TRACKING_STOP = 10600
        const val MSG_TRACKING_STOP_RESPONSE = 10601
        const val MSG_MONITORING_START = 10800
        const val MSG_MONITORING_START_RESPONSE = 10801
        const val MSG_MONITORING_STOP = 10805
        const val MSG_MONITORING_STOP_RESPONSE = 10806
        const val MSG_MONITORING_GET = 10810

        // Servo & Joystick
        const val MSG_JOYSTICK_TURN_START = 10700
        const val MSG_JOYSTICK_TURN_START_RESPONSE = 10701
        const val MSG_JOYSTICK_TURN_STOP = 10702
        const val MSG_JOYSTICK_TURN_STOP_RESPONSE = 10703
        const val MSG_ROTATE_START = 10900
        const val MSG_ROTATE_START_RESPONSE = 10901
        const val MSG_ROTATE_TO_STOP = 10910
        const val MSG_ROTATE_TO_STOP_RESPONSE = 10911
        const val MSG_ROTATE_BY_START = 10920
        const val MSG_ROTATE_BY_START_RESPONSE = 10921
    }

    private val _events = MutableSharedFlow<String>(extraBufferCapacity = 128)
    val events: SharedFlow<String> = _events

    @Volatile
    var isConnected: Boolean = false
        private set

    @Volatile
    var connectionLabel: String = "FTConnect未接続"
        private set

    private var serviceMessenger: Messenger? = null
    private var serviceBound = false
    private var bindDeferred: CompletableDeferred<Boolean>? = null
    private val pendingResponses = ConcurrentHashMap<Int, CompletableDeferred<Bundle?>>()
    private val sendMutex = Mutex()
    private val opMutex = Mutex()

    @Volatile private var activeRequestWhat: Int? = null
    @Volatile private var activeResponseWhat: Int? = null
    @Volatile private var isMonitoringActive: Boolean = false
    @Volatile private var isTrackingSessionActive: Boolean = false
    @Volatile private var isTrackingRpcStarted: Boolean = false
    @Volatile private var isJoystickActive: Boolean = false
    @Volatile private var isRotating: Boolean = false
    @Volatile private var isSearching: Boolean = false

    // Cached FTConnect settings from MSG_GET_SETTING_PARAM_RESPONSE
    @Volatile private var cachedTargetType: Int = 0
    @Volatile private var cachedActiveTargetId: Int = 0
    @Volatile private var cachedUseLaser: Boolean = false
    @Volatile private var cachedGuideLight: Boolean = true
    @Volatile private var cachedTargetLockMode: Int = 1

    private val incomingHandler = object : Handler(Looper.getMainLooper()) {
        override fun handleMessage(msg: Message) {
            val data = msg.data?.apply { classLoader = context.classLoader }
            val waiter = pendingResponses.remove(msg.what)
            if (waiter != null) {
                waiter.complete(data)
            } else if (activeRequestWhat == msg.what) {
                activeResponseWhat?.let { respWhat ->
                    pendingResponses.remove(respWhat)?.complete(data)
                }
            }
            handleServiceNotification(msg.what, msg.arg1, msg.arg2, data)
        }
    }

    private val clientMessenger = Messenger(incomingHandler)

    private val serviceConnection = object : ServiceConnection {
        override fun onServiceConnected(name: ComponentName?, service: IBinder?) {
            serviceMessenger = Messenger(service)
            serviceBound = true
            bindDeferred?.complete(true)
        }

        override fun onServiceDisconnected(name: ComponentName?) {
            serviceMessenger = null
            serviceBound = false
            val wasConnected = isConnected
            isConnected = false
            isMonitoringActive = false
            isTrackingSessionActive = false
            isTrackingRpcStarted = false
            isJoystickActive = false
            isRotating = false
            isSearching = false
            pendingResponses.values.forEach { it.cancel() }
            pendingResponses.clear()
            bindDeferred?.complete(false)
            if (wasConnected) {
                emitJsonEvent("linkdown") {
                    put("reason", "FTConnectサービスとの接続が切断されました")
                }
            }
        }
    }

    fun isInstalled(): Boolean {
        return runCatching {
            val pm = context.packageManager
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getPackageInfo(FTCONNECT_PACKAGE, PackageManager.PackageInfoFlags.of(0))
            } else {
                @Suppress("DEPRECATION")
                pm.getPackageInfo(FTCONNECT_PACKAGE, 0)
            }
            true
        }.getOrDefault(false)
    }

    private fun emitJsonEvent(type: String, builder: JSONObject.() -> Unit) {
        val json = JSONObject().apply {
            put("type", type)
            builder()
        }.toString()
        scope.launch {
            _events.emit(json)
        }
    }

    private fun summarizeBundle(data: Bundle?): String {
        if (data == null) return "null"
        return runCatching {
            val keys = data.keySet().orEmpty()
            if (keys.isEmpty()) return@runCatching "{}"
            keys.joinToString(", ") { k ->
                @Suppress("DEPRECATION")
                val v = data.get(k)
                "$k=$v"
            }
        }.getOrDefault("{bundle}")
    }

    private fun handleServiceNotification(what: Int, arg1: Int, arg2: Int, data: Bundle?) {
        if (what != MSG_MONITORING_GET) {
            emitJsonEvent("ft_log") {
                put("message", "IPC RX what=$what arg1=$arg1 arg2=$arg2 ${summarizeBundle(data)}")
            }
        }

        when (what) {
            MSG_MONITORING_GET -> {
                if (data == null) return
                emitJsonEvent("monitoring") {
                    if (data.containsKey("observe_angle_h")) {
                        put("haRad", data.getDouble("observe_angle_h"))
                    }
                    if (data.containsKey("observe_angle_v")) {
                        put("vaRad", data.getDouble("observe_angle_v"))
                    }
                    if (data.containsKey("auto_lock_state")) {
                        put("prismLocked", data.getBoolean("auto_lock_state"))
                    }
                    if (data.containsKey("battery_state")) {
                        val battStr = data.getString("battery_state")
                        battStr?.toIntOrNull()?.let { put("batteryPct", it) }
                    }
                    val err = data.getString("error_message")
                    if (!err.isNullOrEmpty()) put("error", err)
                }
            }

            MSG_OBSERVE_RESPONSE -> {
                if (data == null) return
                emitJsonEvent("observe") {
                    if (data.containsKey("observe_angle_h")) {
                        put("haRad", data.getDouble("observe_angle_h"))
                    }
                    if (data.containsKey("observe_angle_v")) {
                        put("vaRad", data.getDouble("observe_angle_v"))
                    }
                    if (data.containsKey("observe_slant_distance")) {
                        put("sd", data.getDouble("observe_slant_distance"))
                    }
                    if (data.containsKey("auto_lock_state")) {
                        put("prismLocked", data.getBoolean("auto_lock_state"))
                    }
                    if (data.containsKey("battery_state")) {
                        data.getString("battery_state")?.toIntOrNull()?.let { put("batteryPct", it) }
                    }
                    val err = data.getString("error_message")
                    if (!err.isNullOrEmpty()) put("error", err)
                }
            }

            MSG_GET_SETTING_PARAM_RESPONSE -> {
                if (data != null) {
                    cachedTargetType = data.getInt("target_type", cachedTargetType)
                    cachedActiveTargetId = data.getInt("active_target_id", cachedActiveTargetId)
                    cachedUseLaser = data.getBoolean("use_laser", cachedUseLaser)
                    cachedGuideLight = data.getBoolean("guide_light", cachedGuideLight)
                    cachedTargetLockMode = data.getInt("target_lock_mode", cachedTargetLockMode)
                    emitJsonEvent("settings") {
                        put("targetType", cachedTargetType)
                        put("activeTargetId", cachedActiveTargetId)
                        put("useLaser", cachedUseLaser)
                        put("guideLight", cachedGuideLight)
                        put("targetLockMode", cachedTargetLockMode)
                    }
                }
            }

            MSG_SEARCH_STATE -> {
                emitJsonEvent("search_state") {
                    if (data?.containsKey("auto_lock_state") == true) {
                        put("prismLocked", data.getBoolean("auto_lock_state"))
                    }
                    val err = data?.getString("error_message")
                    if (!err.isNullOrEmpty()) put("error", err)
                }
            }

            MSG_TRACKING_STATE_CHANGED -> {
                emitJsonEvent("tracking_state") {
                    if (data?.containsKey("observe_angle_h") == true) {
                        put("haRad", data.getDouble("observe_angle_h"))
                    }
                    if (data?.containsKey("observe_angle_v") == true) {
                        put("vaRad", data.getDouble("observe_angle_v"))
                    }
                    if (data?.containsKey("observe_slant_distance") == true) {
                        put("sd", data.getDouble("observe_slant_distance"))
                    }
                    if (data?.containsKey("auto_lock_state") == true) {
                        put("prismLocked", data.getBoolean("auto_lock_state"))
                    }
                    if (data?.containsKey("battery_state") == true) {
                        data.getString("battery_state")?.toIntOrNull()?.let { put("batteryPct", it) }
                    }
                    val err = data?.getString("error_message")
                    if (!err.isNullOrEmpty()) put("error", err)
                }
            }

            MSG_LINKDOWN_TRIMBLE_TS -> {
                isConnected = false
                isMonitoringActive = false
                isTrackingSessionActive = false
                isTrackingRpcStarted = false
                isJoystickActive = false
                isRotating = false
                isSearching = false
                emitJsonEvent("linkdown") {
                    put("reason", "FTConnect経由のTS通信が切断されました (LINKDOWN)")
                }
            }

            MSG_REQUEST_RECONNECT_WIFI -> {
                emitJsonEvent("warning") {
                    put("message", "FTConnectからWi-Fi再接続要求を受信しました")
                }
            }

            else -> {
                val err = data?.getString("error_message")
                if (!err.isNullOrEmpty()) {
                    emitJsonEvent("ft_error") {
                        put("what", what)
                        put("message", err)
                    }
                }
            }
        }
    }

    private suspend fun ensureBound(): Boolean {
        if (serviceBound && serviceMessenger != null) return true
        if (!isInstalled()) {
            throw IllegalStateException("FTConnectアプリ (jp.co.fukuicompu.ftconnect) がインストールされていません")
        }

        val deferred = CompletableDeferred<Boolean>()
        bindDeferred = deferred
        val intent = Intent().apply {
            component = ComponentName(FTCONNECT_PACKAGE, FTCONNECT_SERVICE)
        }
        val started = runCatching {
            context.bindService(intent, serviceConnection, Context.BIND_AUTO_CREATE)
        }.getOrElse { err ->
            bindDeferred = null
            throw IllegalStateException("FTConnectサービスへのバインドに失敗しました: ${err.message}")
        }
        if (!started) {
            bindDeferred = null
            throw IllegalStateException("FTConnectサービスを起動できませんでした")
        }

        val ok = withTimeout(6000) { deferred.await() }
        bindDeferred = null
        return ok && serviceMessenger != null
    }

    private suspend fun sendFireAndForget(what: Int, bundle: Bundle? = null) {
        sendMutex.withLock {
            val messenger = serviceMessenger ?: throw IllegalStateException("FTConnect未バインド")
            val msg = Message.obtain(null, what).apply {
                replyTo = clientMessenger
                data = bundle ?: Bundle()
            }
            messenger.send(msg)
        }
    }

    private suspend fun requestRaw(
        what: Int,
        responseWhat: Int,
        bundle: Bundle? = null,
        timeoutMs: Long = 8000
    ): Bundle? {
        val deferred = CompletableDeferred<Bundle?>()
        pendingResponses.remove(responseWhat)?.cancel()
        pendingResponses[responseWhat] = deferred
        activeRequestWhat = what
        activeResponseWhat = responseWhat
        try {
            sendFireAndForget(what, bundle)
            return withTimeout(timeoutMs) { deferred.await() }
        } catch (t: Throwable) {
            pendingResponses.remove(responseWhat)
            throw t
        } finally {
            if (activeRequestWhat == what) activeRequestWhat = null
            if (activeResponseWhat == responseWhat) activeResponseWhat = null
        }
    }

    private suspend fun request(
        what: Int,
        responseWhat: Int,
        bundle: Bundle? = null,
        timeoutMs: Long = 8000
    ): Bundle? = opMutex.withLock {
        requestRaw(what, responseWhat, bundle, timeoutMs)
    }

    suspend fun connectBluetooth(address: String, deviceType: Int = 2): String {
        if (!ensureBound()) {
            throw IllegalStateException("FTConnectサービスとの接続に失敗しました")
        }

        // 1. Check FTConnect permission
        val permRes = request(MSG_CHECK_PERMISSION, MSG_CHECK_PERMISSION_RESPONSE, null, 6000)
        val permOk = permRes?.getBoolean("check_permission_result", false) ?: false
        if (!permOk) {
            val err = permRes?.getString("error_message")
            throw IllegalStateException(
                if (!err.isNullOrEmpty()) "FTConnect権限エラー: $err"
                else "FTConnectのライセンス/利用権限チェックに失敗しました (FTConnectアプリ側で初期設定を確認してください)"
            )
        }

        // 2. Enable detailed error message strings
        runCatching {
            sendFireAndForget(MSG_ERROR_RESPONSE_MODE, Bundle().apply {
                putBoolean("error_response_flag", true)
            })
        }

        // 3. Connect Bluetooth TS via FTConnect
        val connBundle = Bundle().apply {
            putString("connect_bluetooth_address", address)
            putInt("connect_device_type", deviceType)
        }
        val connRes = request(
            MSG_CONNECT_TS_BLUETOOTH,
            MSG_CONNECT_TS_BLUETOOTH_RESPONSE,
            connBundle,
            35000
        )
        val connOk = connRes?.getBoolean("connect_bluetooth_result", false) ?: false
        if (!connOk) {
            val errMsg = connRes?.getString("error_message")
            throw IllegalStateException(
                if (!errMsg.isNullOrEmpty()) "FTConnect BT接続失敗: $errMsg"
                else "FTConnect経由でTS ($address) に接続できませんでした"
            )
        }

        isConnected = true
        val modelName = when (deviceType) {
            0 -> "FOCUS 35"
            1 -> "FOCUS 50"
            else -> "Trimble S5/S9"
        }
        connectionLabel = "FTConnect ($modelName · $address)"

        // 4. Query current instrument settings and start live angle monitoring
        runCatching {
            request(MSG_GET_SETTING_PARAM, MSG_GET_SETTING_PARAM_RESPONSE, null, 5000)
        }
        val monRes = runCatching {
            request(MSG_MONITORING_START, MSG_MONITORING_START_RESPONSE, null, 5000)
        }.getOrNull()
        isMonitoringActive = monRes != null

        return connectionLabel
    }

    private suspend fun pauseMonitoringLocked() {
        if (!isMonitoringActive) return
        runCatching {
            requestRaw(MSG_MONITORING_STOP, MSG_MONITORING_STOP_RESPONSE, null, 800)
        }
    }

    private suspend fun resumeMonitoringLocked() {
        if (!isMonitoringActive || isTrackingSessionActive) return
        runCatching {
            requestRaw(MSG_MONITORING_START, MSG_MONITORING_START_RESPONSE, null, 1500)
        }
    }

    suspend fun startTrackingSession(enableAutolock: Boolean = true): JSONObject = opMutex.withLock {
        isTrackingSessionActive = true
        pauseMonitoringLocked()
        if (enableAutolock && cachedTargetLockMode == 0) {
            runCatching {
                val lockRes = requestRaw(MSG_SET_LOCK_MODE, MSG_SET_LOCK_MODE_RESPONSE, Bundle().apply {
                    putInt("target_lock_mode", 1)
                }, 3000)
                if (lockRes?.getBoolean("working_mode_change_result", false) == true) {
                    cachedTargetLockMode = 1
                }
            }
        }
        val trkRes = runCatching {
            requestRaw(MSG_TRACKING_START, MSG_TRACKING_START_RESPONSE, null, 2500)
        }.getOrNull()
        val trkOk = trkRes?.getBoolean("tracking_start_result", trkRes.getBoolean("result", false)) ?: false
        isTrackingRpcStarted = trkOk
        emitJsonEvent("ft_log") {
            put("message", "IPC TX TRACKING_START(10550) ok=$trkOk (fastObserve=true)")
        }
        return@withLock JSONObject().apply {
            put("ok", true)
            put("trackingStarted", trkOk)
        }
    }

    suspend fun stopTrackingSession(): JSONObject = opMutex.withLock {
        val hadTrk = isTrackingRpcStarted
        isTrackingSessionActive = false
        isTrackingRpcStarted = false
        if (hadTrk) {
            runCatching {
                requestRaw(MSG_TRACKING_STOP, MSG_TRACKING_STOP_RESPONSE, null, 1500)
            }
        }
        runCatching { requestRaw(MSG_OBSERVE_STOP, MSG_OBSERVE_STOP_RESPONSE, null, 500) }
        resumeMonitoringLocked()
        emitJsonEvent("ft_log") {
            put("message", "IPC TX TRACKING_STOP(10600) resumedMonitoring=$isMonitoringActive")
        }
        return@withLock JSONObject().apply {
            put("ok", true)
        }
    }

    suspend fun observe(withDistance: Boolean): JSONObject = opMutex.withLock {
        val what = if (withDistance) MSG_OBSERVE_VHSD else MSG_OBSERVE_VH
        val fastMode = isTrackingSessionActive
        if (!fastMode) {
            emitJsonEvent("ft_log") {
                put("message", "IPC TX OBSERVE what=$what (withDistance=$withDistance, monitoring=$isMonitoringActive)")
            }
            // Pause monitoring briefly so continuous angle polling does not collide with EDM shot
            pauseMonitoringLocked()
        }
        val timeoutMs = if (fastMode) 9000L else 15000L
        try {
            var res = runCatching {
                requestRaw(what, MSG_OBSERVE_RESPONSE, null, timeoutMs)
            }.getOrElse { err ->
                if (withDistance) {
                    // Recover once in case a prior observe cycle was stuck in FTConnect
                    runCatching { requestRaw(MSG_OBSERVE_STOP, MSG_OBSERVE_STOP_RESPONSE, null, 600) }
                    requestRaw(what, MSG_OBSERVE_RESPONSE, null, timeoutMs)
                } else {
                    throw err
                }
            } ?: throw IllegalStateException("FTConnect観測応答タイムアウト (what=$what)")

            var err = res.getString("error_message")
            var hasHa = res.containsKey("observe_angle_h")
            var hasSd = res.containsKey("observe_slant_distance")

            if (withDistance && !hasSd && err.isNullOrEmpty()) {
                runCatching { requestRaw(MSG_OBSERVE_STOP, MSG_OBSERVE_STOP_RESPONSE, null, 500) }
                res = requestRaw(what, MSG_OBSERVE_RESPONSE, null, 15000) ?: res
                err = res.getString("error_message")
                hasHa = res.containsKey("observe_angle_h")
                hasSd = res.containsKey("observe_slant_distance")
            }

            if (!err.isNullOrEmpty() && (!hasHa || (withDistance && !hasSd))) {
                throw IllegalStateException(err)
            }
            if (withDistance && !hasSd) {
                throw IllegalStateException(
                    if (!err.isNullOrEmpty()) err else "FTConnect 測距値(SD)を取得できませんでした"
                )
            }

            return@withLock JSONObject().apply {
                if (hasHa) put("haRad", res.getDouble("observe_angle_h"))
                if (res.containsKey("observe_angle_v")) put("vaRad", res.getDouble("observe_angle_v"))
                if (hasSd) put("sd", res.getDouble("observe_slant_distance"))
                if (res.containsKey("auto_lock_state")) put("prismLocked", res.getBoolean("auto_lock_state"))
                res.getString("battery_state")?.toIntOrNull()?.let { put("batteryPct", it) }
                if (!err.isNullOrEmpty()) put("error", err)
            }
        } finally {
            resumeMonitoringLocked()
        }
    }

    suspend fun search(hRangeDeg: Float = 15.0f, vRangeDeg: Float = 15.0f): Boolean = opMutex.withLock {
        isSearching = true
        try {
            runCatching {
                requestRaw(MSG_SET_LOCK_MODE, MSG_SET_LOCK_MODE_RESPONSE, Bundle().apply {
                    putInt("target_lock_mode", 2)
                }, 3000)
            }
            val res = requestRaw(MSG_SEARCH_START, MSG_SEARCH_START_RESPONSE, Bundle().apply {
                putFloat("search_param_h", hRangeDeg)
                putFloat("search_param_v", vRangeDeg)
            }, 25000)
            val err = res?.getString("error_message")
            val ok = res?.getBoolean("search_start_result", false) ?: false
            if (!ok && !err.isNullOrEmpty()) {
                throw IllegalStateException(err)
            }
            return@withLock ok
        } finally {
            isSearching = false
        }
    }

    suspend fun stopSearch(): Boolean {
        if (!isSearching) return true
        isSearching = false
        val res = runCatching {
            requestRaw(MSG_SEARCH_STOP, MSG_SEARCH_STOP_RESPONSE, null, 1500)
        }.getOrNull()
        return res?.getBoolean("search_stop_result", false) ?: false
    }

    suspend fun turnTo(haRad: Double, vaRad: Double): Boolean = opMutex.withLock {
        isRotating = true
        try {
            val res = requestRaw(MSG_ROTATE_START, MSG_ROTATE_START_RESPONSE, Bundle().apply {
                putDouble("observe_angle_h", haRad)
                putDouble("observe_angle_v", vaRad)
            }, 15000)
            val err = res?.getString("error_message")
            val ok = res?.getBoolean("rotate_result", false) ?: false
            if (!ok && !err.isNullOrEmpty()) {
                throw IllegalStateException(err)
            }
            return@withLock ok
        } finally {
            isRotating = false
        }
    }

    suspend fun turnBy(deltaHaRad: Double, deltaVaRad: Double): Boolean = opMutex.withLock {
        isRotating = true
        try {
            val res = requestRaw(MSG_ROTATE_BY_START, MSG_ROTATE_BY_START_RESPONSE, Bundle().apply {
                putDouble("observe_angle_h", deltaHaRad)
                putDouble("observe_angle_v", deltaVaRad)
            }, 15000)
            val err = res?.getString("error_message")
            val ok = res?.getBoolean("rotate_result", false) ?: false
            if (!ok && !err.isNullOrEmpty()) {
                throw IllegalStateException(err)
            }
            return@withLock ok
        } finally {
            isRotating = false
        }
    }

    suspend fun startJoystick(direction: Int, speed: Int): Boolean {
        isJoystickActive = true
        emitJsonEvent("ft_log") {
            put("message", "IPC TX JOYSTICK dir=$direction speed=$speed")
        }
        val res = runCatching {
            requestRaw(MSG_JOYSTICK_TURN_START, MSG_JOYSTICK_TURN_START_RESPONSE, Bundle().apply {
                putInt("joystick_turn_direction", direction)
                putInt("joystick_turn_speed", speed)
            }, 2500)
        }.getOrNull()
        return res != null
    }

    suspend fun stopJoystick() {
        val wasRotating = isRotating
        isJoystickActive = false
        isRotating = false
        // Do NOT acquire opMutex or wait on long 3s+3s timeouts here, so stop never blocks observe/guidelight
        runCatching { requestRaw(MSG_JOYSTICK_TURN_STOP, MSG_JOYSTICK_TURN_STOP_RESPONSE, null, 700) }
        if (wasRotating) {
            runCatching { requestRaw(MSG_ROTATE_TO_STOP, MSG_ROTATE_TO_STOP_RESPONSE, null, 700) }
        }
    }

    suspend fun setLockMode(lockMode: Int): JSONObject = opMutex.withLock {
        emitJsonEvent("ft_log") {
            put("message", "IPC TX SET_LOCK_MODE lockMode=$lockMode")
        }
        val res = requestRaw(MSG_SET_LOCK_MODE, MSG_SET_LOCK_MODE_RESPONSE, Bundle().apply {
            putInt("target_lock_mode", lockMode)
        }, 5000) ?: throw IllegalStateException("FTConnect 追尾モード変更タイムアウト")
        val ok = res.getBoolean("working_mode_change_result", false)
        val err = res.getString("error_message")
        if (ok) {
            cachedTargetLockMode = lockMode
        } else if (!err.isNullOrEmpty()) {
            throw IllegalStateException(err)
        } else {
            throw IllegalStateException("FTConnect 追尾モード変更が拒否されました (lockMode=$lockMode)")
        }
        return@withLock JSONObject().apply {
            put("ok", ok)
            put("targetLockMode", lockMode)
        }
    }

    suspend fun setTargetAndLaser(
        targetType: Int,
        activeTargetId: Int,
        useLaser: Boolean,
        guideLight: Boolean
    ): JSONObject = opMutex.withLock {
        val resolvedTargetId = if (activeTargetId > 0) activeTargetId else cachedActiveTargetId
        emitJsonEvent("ft_log") {
            put(
                "message",
                "IPC TX SET_SETTING_PARAM targetType=$targetType targetId=$resolvedTargetId useLaser=$useLaser guideLight=$guideLight"
            )
        }
        val res = requestRaw(MSG_SET_SETTING_PARAM, MSG_SET_SETTING_PARAM_RESPONSE, Bundle().apply {
            putInt("target_type", targetType)
            putInt("active_target_id", resolvedTargetId)
            putBoolean("use_laser", useLaser)
            putBoolean("guide_light", guideLight)
            putInt("target_lock_mode", cachedTargetLockMode)
        }, 5000) ?: throw IllegalStateException("FTConnect ターゲット/レーザー設定タイムアウト")
        val ok = res.getBoolean("set_parameter_result", false)
        val err = res.getString("error_message")
        if (ok) {
            cachedTargetType = targetType
            cachedActiveTargetId = resolvedTargetId
            cachedUseLaser = useLaser
            cachedGuideLight = guideLight
        } else {
            throw IllegalStateException(
                if (!err.isNullOrEmpty()) err else "FTConnect ターゲット/レーザー設定が拒否されました"
            )
        }
        return@withLock JSONObject().apply {
            put("ok", ok)
            put("targetType", targetType)
            put("activeTargetId", resolvedTargetId)
            put("useLaser", useLaser)
            put("guideLight", guideLight)
        }
    }

    suspend fun setGuideLight(enabled: Boolean): JSONObject = opMutex.withLock {
        emitJsonEvent("ft_log") {
            put("message", "IPC TX SET_GUIDELIGHT enabled=$enabled")
        }
        val res = runCatching {
            requestRaw(MSG_SET_GUIDELIGHT, MSG_SET_GUIDELIGHT_RESPONSE, Bundle().apply {
                putBoolean("guide_light", enabled)
            }, 3500)
        }.getOrNull()
        val directOk = res?.getBoolean("guide_light_result", false) ?: false
        val directErr = res?.getString("error_message")

        if (directOk) {
            cachedGuideLight = enabled
            return@withLock JSONObject().apply {
                put("ok", true)
                put("guideLight", enabled)
                put("method", "MSG_SET_GUIDELIGHT")
            }
        }

        // Fallback: Some Trimble S5 / FTConnect builds apply guide_light via MSG_SET_SETTING_PARAM (10210)
        emitJsonEvent("ft_log") {
            put(
                "message",
                "IPC SET_GUIDELIGHT(10260) 未成功 (ok=$directOk err=${directErr ?: "timeout"}) -> SET_SETTING_PARAM(10210) へフォールバック"
            )
        }
        val paramRes = requestRaw(MSG_SET_SETTING_PARAM, MSG_SET_SETTING_PARAM_RESPONSE, Bundle().apply {
            putInt("target_type", cachedTargetType)
            putInt("active_target_id", cachedActiveTargetId)
            putBoolean("use_laser", cachedUseLaser)
            putBoolean("guide_light", enabled)
            putInt("target_lock_mode", cachedTargetLockMode)
        }, 4500)
        val paramOk = paramRes?.getBoolean("set_parameter_result", false) ?: false
        val paramErr = paramRes?.getString("error_message")
        if (paramOk) {
            cachedGuideLight = enabled
            return@withLock JSONObject().apply {
                put("ok", true)
                put("guideLight", enabled)
                put("method", "MSG_SET_SETTING_PARAM")
            }
        }

        val errMsg = paramErr?.takeIf { it.isNotEmpty() }
            ?: directErr?.takeIf { it.isNotEmpty() }
            ?: "FTConnect ガイドライト設定が応答しませんでした (10260/10210)"
        throw IllegalStateException(errMsg)
    }

    suspend fun setStatusLight(enabled: Boolean): JSONObject = opMutex.withLock {
        val res = requestRaw(MSG_SET_STATUS_LIGHT, MSG_SET_STATUS_LIGHT_RESPONSE, Bundle().apply {
            putBoolean("status_light", enabled)
        }, 4500) ?: throw IllegalStateException("FTConnect ステータスライト応答タイムアウト")
        val ok = res.getBoolean("status_light_result", false)
        val err = res.getString("error_message")
        if (!ok) {
            throw IllegalStateException(
                if (!err.isNullOrEmpty()) err else "FTConnect ステータスライト設定が拒否されました"
            )
        }
        return@withLock JSONObject().apply {
            put("ok", true)
            put("statusLight", enabled)
        }
    }

    suspend fun setZeroHorizonAngle(angleRad: Double) {
        sendFireAndForget(MSG_SET_ZERO_HORIZON_ANGLE, Bundle().apply {
            putDouble("zero_horizon_Angle", angleRad)
        })
    }

    suspend fun close() {
        val wasConnected = isConnected
        isConnected = false
        isMonitoringActive = false
        isTrackingSessionActive = false
        isTrackingRpcStarted = false
        isJoystickActive = false
        isRotating = false
        isSearching = false
        if (serviceBound && serviceMessenger != null) {
            if (wasConnected) {
                runCatching { requestRaw(MSG_MONITORING_STOP, MSG_MONITORING_STOP_RESPONSE, null, 1000) }
                runCatching { requestRaw(MSG_DISCONNECT_TRIMBLE_TS, MSG_DISCONNECT_TRIMBLE_TS_RESPONSE, null, 1500) }
            }
            runCatching { context.unbindService(serviceConnection) }
        }
        serviceBound = false
        serviceMessenger = null
        pendingResponses.values.forEach { it.cancel() }
        pendingResponses.clear()
        connectionLabel = "FTConnect未接続"
    }
}
