# Copyright (c) 2026 Satya Narayan Sahu. All rights reserved. No license granted.

# Attributes required by Gson, Retrofit and the Compose compiler.
-keepattributes Signature, InnerClasses, EnclosingMethod, Exceptions, *Annotation*
-keepattributes SourceFile, LineNumberTable

# Wire models are populated by Gson reflection: field names must survive.
-keep class earth.snsx.nadi.data.** { *; }
-keep interface earth.snsx.nadi.data.** { *; }

# Canonical JSON / Ed25519 protocol code is reached reflectively in places.
-keep class earth.snsx.nadi.q.** { *; }
-keep class earth.snsx.nadi.security.** { *; }

# Gson's own reflective access points.
-keep class com.google.gson.** { *; }
-dontwarn com.google.gson.**
-dontwarn okhttp3.internal.**
-dontwarn org.bouncycastle.**
