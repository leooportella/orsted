using System;
using System.Runtime.InteropServices;

namespace Orsted
{
    static class FolderDialog
    {
        [ComImport, Guid("DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7")] class Dialog { }

        [ComImport, Guid("42F85136-DB7E-439C-85F1-E4075D135FC8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IDialog
        {
            [PreserveSig] int Show(IntPtr owner);
            void SetFileTypes(uint n, IntPtr types);
            void SetFileTypeIndex(uint i);
            void GetFileTypeIndex(out uint i);
            void Advise(IntPtr events, out uint cookie);
            void Unadvise(uint cookie);
            void SetOptions(uint o);
            void GetOptions(out uint o);
            void SetDefaultFolder(IItem i);
            void SetFolder(IItem i);
            void GetFolder(out IItem i);
            void GetCurrentSelection(out IItem i);
            void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string s);
            void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string s);
            void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string s);
            void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string s);
            void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string s);
            void GetResult(out IItem i);
        }

        [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IItem
        {
            void BindToHandler(IntPtr c, ref Guid h, ref Guid r, out IntPtr v);
            void GetParent(out IItem i);
            void GetDisplayName(uint form, [MarshalAs(UnmanagedType.LPWStr)] out string s);
        }

        public static string Ask(IntPtr owner, string title)
        {
            var d = (IDialog)new Dialog();
            try
            {
                uint o;
                d.GetOptions(out o);
                d.SetOptions(o | 0x20 | 0x40);
                d.SetTitle(title);
                if (d.Show(owner) != 0) return null;
                IItem i;
                string s;
                d.GetResult(out i);
                i.GetDisplayName(0x80058000, out s);
                return s;
            }
            catch (COMException) { return null; }
            finally { Marshal.ReleaseComObject(d); }
        }
    }
}
