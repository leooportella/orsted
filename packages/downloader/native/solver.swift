import Foundation
import JavaScriptCore

let source = String(decoding: FileHandle.standardInput.readDataToEndOfFile(), as: UTF8.self)
let context = JSContext()!
var failure: String?
context.exceptionHandler = { _, e in if failure == nil { failure = e?.toString() ?? "unknown error" } }
let log: @convention(block) () -> Void = {
    let line = (JSContext.currentArguments() ?? []).map { ($0 as! JSValue).toString() ?? "" }.joined(separator: " ")
    FileHandle.standardOutput.write(Data((line + "\n").utf8))
}
let console = JSValue(newObjectIn: context)!
for name in ["log", "info", "debug"] { console.setObject(log, forKeyedSubscript: name as NSString) }
let quiet: @convention(block) () -> Void = {}
for name in ["warn", "error"] { console.setObject(quiet, forKeyedSubscript: name as NSString) }
context.setObject(console, forKeyedSubscript: "console" as NSString)
context.evaluateScript(source)
if let failure { FileHandle.standardError.write(Data(failure.utf8)); exit(1) }
