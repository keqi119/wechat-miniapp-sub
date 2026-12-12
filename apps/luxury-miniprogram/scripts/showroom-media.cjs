const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const library = path.join(__dirname, '../review-assets/showroom');
const candidates = [
  ...Array.from({length:26}, (_,i)=>'model-'+String(i+1).padStart(2,'0')+'.webp'),
  'spider.webp', 'bentley-front.jpg', 'urus-front.jpg'
];

// The review package uses reference pictures. Production is an explicit, hash-bound opt-in per image.
function selectMedia(review, approvals, readMedia=fs.readFileSync) {
  if (!approvals || typeof approvals !== 'object' || Array.isArray(approvals)) throw Error('Invalid showroom approvals');
  const selected = {};
  for (const name of review ? candidates : Object.keys(approvals)) {
    if (!candidates.includes(name)) throw Error('Unknown showroom image: '+name);
    const sha256 = crypto.createHash('sha256').update(readMedia(path.join(library, name))).digest('hex');
    const grant = approvals[name];
    if (!review && (grant?.sha256 !== sha256 || typeof grant.evidence !== 'string' || !grant.evidence.trim())) {
      throw Error('Missing or stale showroom approval: '+name);
    }
    selected[name]=sha256;
  }
  return selected;
}

function packageMedia(destination, review) {
  const selected = selectMedia(review, require('../review-assets/approved-media.json'));
  fs.mkdirSync(destination,{recursive:true});
  for (const name of Object.keys(selected)) {
    fs.copyFileSync(path.join(library,name),path.join(destination,name));
  }
  return Object.keys(selected);
}
module.exports = {selectMedia, packageMedia};
