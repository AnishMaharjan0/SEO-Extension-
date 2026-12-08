// Diagnostic script to check extension loading status
// Run this in Chrome DevTools Console on any webpage

try {
  // Check if our content script is loaded
  const scripts = Array.from(document.querySelectorAll('script'))
    .filter(s => s.src && s.src.includes('content.js'));
  
  console.log('=== SEO Inspector Pro Diagnostic ===');
  console.log('Content scripts found:', scripts.length);
  
  // Check for message passing
  if (window.chrome && window.chrome.runtime) {
    console.log('Chrome runtime available:', true);
    console.log('Extension ID:', window.chrome.runtime.id);
  } else {
    console.log('Chrome runtime NOT available');
  }
  
  // Check for our message types
  if (window.SEO_INSPECTOR) {
    console.log('SEO Inspector global exists:', true);
  } else {
    console.log('SEO Inspector global NOT found (expected in content scripts)');
  }
  
  console.log('===============================');
  
} catch (error) {
  console.error('Diagnostic error:', error);
}