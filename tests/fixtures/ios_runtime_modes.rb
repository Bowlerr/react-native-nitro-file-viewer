require "json"

# Execute the actual podspec and generated autolinking Ruby. Only CocoaPods'
# specification/React Native integration boundary is controlled; no resolver,
# engine, compilation or installation is exercised.
module Pod
  module UI
    def self.puts(_message); end
  end

  class Spec
    attr_reader :attributes_hash

    def initialize
      @attributes_hash = { "dependencies" => {} }
      yield self
      $nfv_spec = self
    end

    def dependency(name, *versions)
      @attributes_hash.fetch("dependencies")[name] = versions
    end

    def method_missing(name, *values)
      key = name.to_s
      return @attributes_hash.fetch(key) if values.empty? && @attributes_hash.key?(key)
      return super unless key.end_with?("=") && values.length == 1
      @attributes_hash[key.delete_suffix("=")] = values.first
    end

    def respond_to_missing?(name, include_private = false)
      name.to_s.end_with?("=") || @attributes_hash.key?(name.to_s) || super
    end
  end
end

def min_ios_version_supported
  "15.1"
end

def install_modules_dependencies(_spec); end

begin
  load ARGV.fetch(0)
  STDOUT.write(JSON.generate({ "ok" => true, "spec" => $nfv_spec.attributes_hash }))
rescue StandardError => error
  STDOUT.write(JSON.generate({ "ok" => false, "error" => error.message }))
end
