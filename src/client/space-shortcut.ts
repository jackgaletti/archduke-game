export function isSpaceShortcut(e:KeyboardEvent){
 if(e.code!=='Space'||e.defaultPrevented||e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||
  (e.target instanceof Element&&e.target.closest('input,textarea,select,[contenteditable]:not([contenteditable=false])')))return false;
 if(e.repeat){e.preventDefault();return false;}
 return true;
}
