package br.com.mielectric.operator.kdf

import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

class OperatorKdfModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("EmOperatorKdf")

    AsyncFunction("derive") Coroutine { password: ByteArray, salt: ByteArray ->
      try {
        withContext(Dispatchers.Default) {
          OperatorKdf.derive(password, salt)
        }
      } finally {
        password.fill(0)
      }
    }
  }
}
