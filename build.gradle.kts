plugins {
    kotlin("jvm") version "2.1.20"
    kotlin("plugin.serialization") version "2.1.20"
    application
}

repositories { mavenCentral() }

dependencies {
    implementation("com.github.luben:zstd-jni:1.5.6-9")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.8.1")
    testImplementation(kotlin("test"))
}

kotlin { jvmToolchain(21) }

application {
    mainClass.set(providers.gradleProperty("main").getOrElse("setpiece.MainKt"))
    applicationDefaultJvmArgs = listOf("-Xmx6g")
}

tasks.named<JavaExec>("run") {
    // The data repo sits next to this project by default; STL_DATA_DIR overrides it.
    workingDir = rootDir
    standardInput = System.`in`
}

tasks.test { useJUnitPlatform() }
