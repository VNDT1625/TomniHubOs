Pod::Spec.new do |s|
  s.name = 'TomnyStorage'
  s.version = '1.0.0'
  s.summary = 'Exclude Tomny temporary upload staging from iOS backups'
  s.description = s.summary
  s.license = { :type => 'MIT' }
  s.author = 'Tomny'
  s.homepage = 'https://expo.dev'
  s.platforms = { :ios => '15.1' }
  s.source = { :path => '.' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.{h,m,mm,swift}'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
