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
-keep class com.google.gson.reflect.TypeToken { *; }
-keep class * extends com.google.gson.reflect.TypeToken
-keepclassmembers class * {
    @com.google.gson.annotations.SerializedName <fields>;
    @com.google.gson.annotations.Expose <fields>;
}
-dontwarn com.google.gson.**
-dontwarn okhttp3.internal.**
-dontwarn org.bouncycastle.**

# Retrofit 2.9.0's bundled consumer rules are incomplete under R8 full mode.
# Without these, generic signatures on service return types and Kotlin
# Continuation parameters are rewritten to raw Class values, which causes
# "java.lang.Class cannot be cast to java.lang.reflect.ParameterizedType"
# while Retrofit parses the service interface.
-keepattributes Signature, InnerClasses, EnclosingMethod
-keepattributes RuntimeVisibleAnnotations, RuntimeVisibleParameterAnnotations
-keepattributes AnnotationDefault
-keepclassmembers,allowshrinking,allowobfuscation interface * {
    @retrofit2.http.* <methods>;
}
-if interface * { @retrofit2.http.* <methods>; }
-keep,allowobfuscation interface <1>
-if interface * { @retrofit2.http.* <methods>; }
-keep,allowobfuscation interface * extends <1>

# Preserve the generic type arguments Retrofit reads at runtime.
-keep,allowoptimization,allowshrinking,allowobfuscation class kotlin.coroutines.Continuation
-if interface * { @retrofit2.http.* public *** *(...); }
-keep,allowoptimization,allowshrinking,allowobfuscation class <3>
-keep,allowoptimization,allowshrinking,allowobfuscation class retrofit2.Response
