import contextlib,io,tempfile,unittest
from plan import plan,route,expand,stages,profiles,Path
class Tests(unittest.TestCase):
 def setUp(self):
  folder=tempfile.TemporaryDirectory()
  self.addCleanup(folder.cleanup)
  self.root=Path(folder.name)
 def test_feature_sets(self):
  for key in profiles:
   parts,flags,other=expand(key)
   ids={p['id'] for p in parts}
   self.assertEqual(len(ids),len(parts))
   self.assertTrue({'head','torso','white.R','iris.L','lipTop'}<=ids)
   self.assertFalse(set(flags)&set(other))
   self.assertEqual('handV.R' in ids,'gesture' in flags)
  self.assertRaises(ValueError,expand,'bust',['gesture'])
  self.assertRaises(ValueError,expand,'full',[],['gaze'])
 def test_sequential(self):
  with contextlib.redirect_stdout(io.StringIO()):
   plan('bust',self.root,['long','glasses'])
   self.assertRaises(ValueError,plan,'bust',self.root)
   self.assertRaises(ValueError,route,self.root,3,'foo','bar')
   self.assertRaises(ValueError,route,self.root,1,'manifest.json','bar')
   for i in range(1,len(stages)+1):
    self.assertEqual(route(self.root),i)
    f=self.root/f'{i}.test'
    f.write_text(f'test fixture {i}')
    self.assertEqual(route(self.root,i,f.name,'fixture'),i+1)
   (self.root/'4.test').write_text('modified')
   self.assertRaises(ValueError,route,self.root)
if __name__=='__main__':unittest.main()
