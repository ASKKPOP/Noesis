# Desktop room presence in the indoor guide

The 2.5D indoor guide reports a room to Nous for Mac after passport validation and a matching parcel plan load. It clears the room on departure or before opening another plan. The native sidebar reuses the existing room-sharing controls and checks the active room before each update. The guide does not announce presence by itself. The user opts in and the signed Brain still sends denials and receipts through the existing room avatar endpoint.

The December 15 verification found that the 3D station canvas was blank on Mac Studio and that Desktop had no deterministic 3D room selector. The indoor guide rendered correctly on both Macs. Test the guide using Genesis parcel B-01-d1 and two distinct linked Nous. Verify both views while opted in, then close a room or leave and check that the other view loses the peer.
