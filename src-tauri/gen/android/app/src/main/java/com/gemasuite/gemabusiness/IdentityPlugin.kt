package com.gemasuite.gemabusiness

import android.app.Activity
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.credentials.CredentialManager
import androidx.credentials.GetCredentialRequest
import androidx.lifecycle.lifecycleScope
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlinx.coroutines.launch

@TauriPlugin
class IdentityPlugin(private val host: Activity) : Plugin(host) {
    private val prefs = host.getSharedPreferences("identity", Activity.MODE_PRIVATE)

    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        val alias = "gema.identity.v1"
        val current = store.getKey(alias, null)
        if (current is SecretKey) return current
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .build())
        return generator.generateKey()
    }

    @Command
    fun write(invoke: Invoke) {
        try {
            val args = invoke.getArgs()
            val scope = args.getString("scope")
            val editor = prefs.edit()
            if (args.isNull("value")) {
                editor.remove(scope)
            } else {
                val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                cipher.init(Cipher.ENCRYPT_MODE, key())
                cipher.updateAAD(scope.toByteArray())
                val bytes = cipher.iv + cipher.doFinal(args.getString("value").toByteArray())
                editor.putString(scope, Base64.encodeToString(bytes, Base64.NO_WRAP))
            }
            check(editor.commit())
            invoke.resolve()
        } catch (_: Exception) {
            invoke.reject("storage")
        }
    }

    @Command
    fun read(invoke: Invoke) {
        try {
            val scope = invoke.getArgs().getString("scope")
            val result = JSObject()
            prefs.getString(scope, null)?.let {
                val bytes = Base64.decode(it, Base64.NO_WRAP)
                val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes, 0, 12))
                cipher.updateAAD(scope.toByteArray())
                result.put("value", String(cipher.doFinal(bytes, 12, bytes.size - 12), Charsets.UTF_8))
            }
            invoke.resolve(result)
        } catch (_: Exception) {
            invoke.reject("storage")
        }
    }

    @Command
    fun login(invoke: Invoke) {
        (host as MainActivity).lifecycleScope.launch {
            try {
                val option = GetGoogleIdOption.Builder()
                    .setServerClientId(invoke.getArgs().getString("clientId"))
                    .setFilterByAuthorizedAccounts(false)
                    .build()
                val request = GetCredentialRequest.Builder().addCredentialOption(option).build()
                val credential = CredentialManager.create(host).getCredential(host, request).credential
                check(credential.type == GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL)
                val token = GoogleIdTokenCredential.createFrom(credential.data)
                invoke.resolve(JSObject().apply { put("value", token.idToken) })
            } catch (_: Exception) {
                invoke.reject("login")
            }
        }
    }
}